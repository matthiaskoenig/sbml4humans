"""Exercise decoding before size checks through real HTTPX stream interfaces."""

import asyncio
import gzip
import time
import tracemalloc
import zlib
from collections.abc import AsyncIterator, Iterator

import httpx
import pytest

from sbml4humans.bounded_http import CHUNK_SIZE, aiter_body, iter_body
from sbml4humans.limits import ContentTooLargeError


class Chunks(httpx.SyncByteStream, httpx.AsyncByteStream):
    """Expose the same deliberately split raw chunks to both transport APIs."""

    def __init__(self, body: bytes, step: int = 7) -> None:
        """Retain compressed fixture bytes outside the decoder's allocation budget."""
        self.body, self.step = body, step

    def __iter__(self) -> Iterator[bytes]:
        """Split headers, checksums and deflate blocks across transport chunks."""
        for offset in range(0, len(self.body), self.step):
            yield self.body[offset : offset + self.step]

    async def __aiter__(self) -> AsyncIterator[bytes]:
        """Supply the identical raw wire bytes asynchronously."""
        for part in self:
            yield part


def read(body: bytes, encoding: str, limit: int, asynchronous: bool) -> list[bytes]:
    """Decode with a fresh unconsumed response for each caller."""
    response = httpx.Response(
        200, headers={"content-encoding": encoding}, stream=Chunks(body)
    )
    if not asynchronous:
        return list(iter_body(response, limit))

    async def collect() -> list[bytes]:
        return [part async for part in aiter_body(response, limit)]

    return asyncio.run(collect())


@pytest.mark.parametrize("asynchronous", [False, True])
@pytest.mark.parametrize(
    "encoding", ["identity", "gzip", "deflate", "gzip, deflate", "members"]
)
def test_split_encoded_response_is_decoded_and_chunk_bounded(
    encoding: str, asynchronous: bool
) -> None:
    """Supported encoding order, multiple gzip members and boundaries preserve bytes."""
    original = b"SBML source\n" * 20000
    body = original
    if encoding == "members":
        body = gzip.compress(original[:1000]) + gzip.compress(original[1000:])
        encoding = "gzip"
    else:
        for layer in encoding.split(", "):
            if layer == "gzip":
                body = gzip.compress(body)
            elif layer == "deflate":
                body = zlib.compress(body)
    chunks = read(body, encoding, len(original), asynchronous)
    assert b"".join(chunks) == original
    assert max(map(len, chunks)) <= CHUNK_SIZE


@pytest.mark.parametrize("asynchronous", [False, True])
def test_bomb_is_refused_before_large_output_allocation(asynchronous: bool) -> None:
    """Both client paths reject a tiny response without allocating its expanded body."""
    body = gzip.compress(b"x" * (8 * 1024**2))
    tracemalloc.start()
    try:
        with pytest.raises(ContentTooLargeError):
            read(body, "gzip", 64 * 1024, asynchronous)
        assert tracemalloc.get_traced_memory()[1] < 1024**2
    finally:
        tracemalloc.stop()


@pytest.mark.parametrize(
    "encoding,body",
    [
        ("gzip", gzip.compress(b"SBML")[:-1]),
        ("deflate", zlib.compress(b"SBML")[:-1]),
        ("br", b"unknown"),
        ("gzip, gzip, gzip", b"unknown"),
        ("gzip", gzip.compress(b"SBML") + b"trailing garbage"),
        ("gzip", gzip.compress(b"") * 33),
    ],
)
def test_malformed_and_excessive_encodings_are_refused(
    encoding: str, body: bytes
) -> None:
    """Incomplete, unsupported and excessive decoding stages fail closed."""
    with pytest.raises(httpx.DecodingError):
        read(body, encoding, 10000, False)


def test_expired_deadline_is_checked_during_decompression() -> None:
    """A fast buffered response still has a complete operation deadline."""
    response = httpx.Response(
        200, stream=Chunks(gzip.compress(b"SBML")), headers={"content-encoding": "gzip"}
    )
    with pytest.raises(TimeoutError):
        list(iter_body(response, 100, deadline=time.monotonic() - 1))
