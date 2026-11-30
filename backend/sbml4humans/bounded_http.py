"""Bound HTTP transfer and decoded output before allocating an expanded body."""

import time
import zlib
from collections.abc import AsyncIterator, Iterator

import httpx

from sbml4humans.limits import ContentTooLargeError, format_size


CHUNK_SIZE = 64 * 1024
ACCEPT_ENCODING = "gzip, deflate"
MAX_ENCODINGS = 2
MAX_GZIP_MEMBERS = 32


def _too_large(limit: int) -> ContentTooLargeError:
    """Name the decoded and transferred size budget without source identifiers."""
    return ContentTooLargeError(
        f"The response exceeds its size limit of {format_size(limit)}."
    )


class _Inflater:
    """Decode one content encoding in bounded output increments."""

    def __init__(self, encoding: str, limit: int) -> None:
        """Accept standard gzip and zlib-wrapped HTTP deflate streams."""
        self.encoding, self.limit = encoding, limit
        self.total = 0
        self.members = 1
        self._bits = zlib.MAX_WBITS | (16 if encoding == "gzip" else 0)
        self._codec = zlib.decompressobj(self._bits)

    def feed(self, content: bytes) -> Iterator[bytes]:
        """Never ask zlib to allocate more than one output chunk."""
        pending = content
        while True:
            if self._codec.eof:
                if not pending:
                    return
                self.members += 1
                if self.encoding != "gzip" or self.members > MAX_GZIP_MEMBERS:
                    raise httpx.DecodingError("Unexpected HTTP encoding trailing data.")
                self._codec = zlib.decompressobj(self._bits)
            maximum = min(CHUNK_SIZE, self.limit - self.total + 1)
            try:
                block = self._codec.decompress(pending, maximum)
            except zlib.error as error:
                raise httpx.DecodingError("Invalid HTTP content encoding.") from error
            self.total += len(block)
            if self.total > self.limit:
                raise _too_large(self.limit)
            pending = (
                self._codec.unused_data
                if self._codec.eof
                else self._codec.unconsumed_tail
            )
            if block:
                yield block
            if not pending and len(block) < maximum:
                return

    def finish(self) -> Iterator[bytes]:
        """Drain bounded pending output and reject truncated compressed streams."""
        yield from self.feed(b"")
        if not self._codec.eof:
            raise httpx.DecodingError("Truncated HTTP content encoding.")


class _Body:
    """Apply a transfer limit and independent budgets to every decoding stage."""

    def __init__(
        self, response: httpx.Response, limit: int, deadline: float | None
    ) -> None:
        """Reject unsupported encodings before reading their body."""
        self.limit, self.deadline = limit, deadline
        self.transferred = 0
        declared = response.headers.get("content-length", "")
        if declared.isdigit() and (len(declared) > 20 or int(declared) > limit):
            raise _too_large(limit)
        value = response.headers.get("content-encoding", "")
        encodings = [part.strip().lower() for part in value.split(",")]
        encodings = [part for part in encodings if part and part != "identity"]
        if (
            len(value) > 128
            or len(encodings) > MAX_ENCODINGS
            or any(part not in {"gzip", "deflate"} for part in encodings)
        ):
            raise httpx.DecodingError("Unsupported HTTP content encoding.")
        self.layers = [_Inflater(part, limit) for part in reversed(encodings)]

    def _check_time(self) -> None:
        """Check the complete transfer deadline between every output chunk."""
        if self.deadline is not None and time.monotonic() > self.deadline:
            raise TimeoutError("The HTTP response exceeded its deadline.")

    def _decode(self, position: int, content: bytes) -> Iterator[bytes]:
        """Pass bounded intermediate output into the next bounded stage."""
        self._check_time()
        if position == len(self.layers):
            for offset in range(0, len(content), CHUNK_SIZE):
                self._check_time()
                yield content[offset : offset + CHUNK_SIZE]
            return
        for block in self.layers[position].feed(content):
            yield from self._decode(position + 1, block)

    def feed(self, content: bytes) -> Iterator[bytes]:
        """Count raw bytes before decoding, including uncompressed responses."""
        self.transferred += len(content)
        if self.transferred > self.limit:
            raise _too_large(self.limit)
        yield from self._decode(0, content)

    def finish(self) -> Iterator[bytes]:
        """Require every encoding layer to reach its verified stream boundary."""
        for position, layer in enumerate(self.layers):
            for block in layer.finish():
                yield from self._decode(position + 1, block)
        self._check_time()


def _buffered(response: httpx.Response) -> Iterator[bytes]:
    """Support already-buffered identity responses supplied by mock transports."""
    if response.headers.get("content-encoding", "identity").lower() != "identity":
        raise httpx.DecodingError("The encoded HTTP response was consumed too early.")
    content = response.content
    for offset in range(0, len(content), CHUNK_SIZE):
        yield content[offset : offset + CHUNK_SIZE]


def iter_body(
    response: httpx.Response, limit: int, *, deadline: float | None = None
) -> Iterator[bytes]:
    """Read raw HTTP chunks without HTTPX's unbounded automatic decompression."""
    body = _Body(response, limit, deadline)
    chunks = _buffered(response) if response.is_stream_consumed else response.iter_raw()
    for chunk in chunks:
        yield from body.feed(chunk)
    yield from body.finish()


async def aiter_body(
    response: httpx.Response, limit: int, *, deadline: float | None = None
) -> AsyncIterator[bytes]:
    """Apply the same byte and decompression budgets to asynchronous clients."""
    body = _Body(response, limit, deadline)
    if response.is_stream_consumed:
        for chunk in _buffered(response):
            for decoded in body.feed(chunk):
                yield decoded
    else:
        async for chunk in response.aiter_raw():
            for decoded in body.feed(chunk):
                yield decoded
    for decoded in body.finish():
        yield decoded
