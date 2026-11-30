# -------------------------------------------------------------------------------------
# Container which serves the sbml4humans FastAPI backend
#   sudo docker build -t sbml4humans-backend .
#   sudo docker run -p 127.0.0.1:1444:1444 sbml4humans-backend
# -------------------------------------------------------------------------------------
# Native parsing is compiled from the same reviewed revision as the browser package.
FROM ghcr.io/astral-sh/uv:0.13.10@sha256:a3ea1357342c1a4bf9a0c53a3deb1b55379aefa037338d8113d5771efa01774f AS uv-bin

FROM rust:1.100-slim-trixie@sha256:24516ae4487ab804e3db145c93f7240e58e225587ab9b7c62ea31a218727bf67 AS native-tools
COPY --from=uv-bin /uv /usr/local/bin/uv
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 gcc g++ cmake make libc6-dev git libexpat1-dev zlib1g-dev libbz2-dev \
    && rm -rf /var/lib/apt/lists/*

FROM native-tools AS native-parser
WORKDIR /build
COPY parser-source.json /build/parser-source.json
COPY scripts/build_parser.py /build/scripts/build_parser.py
COPY scripts/security_native.py /build/scripts/security_native.py
COPY backend/build_native.py backend/libsbml-source.json /build/backend/
RUN python3 scripts/security_native.py prepare /build/core \
    && python3 scripts/build_parser.py --source /build/core --wheel-out /wheels

# Use the same Python release and checksum as the pinned interpreter image.
FROM python:3.14-slim-trixie@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604 AS pyexpat-source
COPY scripts/security_pyexpat.py /build/scripts/security_pyexpat.py
RUN timeout 120s python /build/scripts/security_pyexpat.py prepare /build/python-source

# Share the fixed Expat release between libSBML and CPython's XML extensions.
FROM native-tools AS expat-build
WORKDIR /build
COPY scripts/security_native.py /build/scripts/security_native.py
COPY scripts/security_expat.py /build/scripts/security_expat.py
COPY backend/expat-source.json /build/backend/expat-source.json
RUN python3 scripts/security_expat.py prepare /build/expat-source \
    && cmake -S /build/expat-source/expat -B /build/expat-build \
        -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX=/opt/expat -DCMAKE_INSTALL_LIBDIR=lib \
        -DEXPAT_SHARED_LIBS=ON -DEXPAT_BUILD_TOOLS=OFF -DEXPAT_BUILD_EXAMPLES=OFF \
        -DEXPAT_BUILD_TESTS=OFF -DEXPAT_BUILD_DOCS=OFF -DEXPAT_CHAR_TYPE=char -DEXPAT_GE=ON \
    && cmake --build /build/expat-build --parallel 2 \
    && cmake --install /build/expat-build
COPY --from=pyexpat-source /usr/local /usr/local
COPY --from=pyexpat-source /build/python-source /build/python-source
COPY --from=pyexpat-source /build/scripts/security_pyexpat.py /build/scripts/security_pyexpat.py
RUN LD_LIBRARY_PATH=/usr/local/lib /usr/local/bin/python /build/scripts/security_pyexpat.py \
    build /build/python-source /opt/expat /opt/pyexpat

FROM python:3.14-slim-trixie@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604 AS backend-build
COPY --from=uv-bin /uv /usr/local/bin/uv
RUN apt-get update \
    && apt-get install -y --no-install-recommends libexpat1 zlib1g libbz2-1.0 \
    && rm -rf /var/lib/apt/lists/*
ENV UV_PYTHON_DOWNLOADS=never \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /build/backend
COPY backend/pyproject.toml backend/uv.lock backend/README.md backend/LICENSE backend/hatch_build.py backend/build_native.py backend/libsbml-source.json ./
COPY backend/licenses ./licenses
COPY backend/sbml4humans ./sbml4humans
COPY --from=native-parser /wheels /wheels
RUN SBML4HUMANS_NATIVE_WHEEL=/wheels uv sync --locked --no-default-groups --no-editable --no-cache

FROM python:3.14-slim-trixie@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PATH="/opt/venv/bin:$PATH"
ARG SBML4HUMANS_SECURITY_REFRESH=manual

RUN test -n "$SBML4HUMANS_SECURITY_REFRESH" \
    && apt-get update \
    && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends zlib1g libbz2-1.0 \
    && python -m pip uninstall --yes pip \
    && rm -rf /var/lib/apt/lists/*

COPY --from=expat-build /opt/expat/lib/libexpat.so.1.* /usr/local/lib/
COPY --from=expat-build /opt/pyexpat/ /usr/local/lib/python3.14/lib-dynload/
COPY --from=expat-build /build/expat-source/expat/COPYING /usr/share/doc/sbml4humans/expat.LICENSE
COPY --from=expat-build /build/backend/expat-source.json /usr/share/doc/sbml4humans/expat-source.json
RUN ldconfig \
    && ! dpkg-query -s libexpat1 >/dev/null 2>&1 \
    && python -c 'import _elementtree,ctypes,json,pathlib,pyexpat,xml.etree.ElementTree as xml; lib=ctypes.CDLL("libexpat.so.1"); lib.XML_ExpatVersion.restype=ctypes.c_char_p; pin=json.loads(pathlib.Path("/usr/share/doc/sbml4humans/expat-source.json").read_text()); assert lib.XML_ExpatVersion().decode() == pyexpat.EXPAT_VERSION == "expat_" + pin["version"]; assert dict(pyexpat.features)["sizeof(XML_Char)"] == 1; assert xml.XMLParser is _elementtree.XMLParser; assert xml.fromstring("<model/>").tag == "model"'

COPY --from=backend-build /opt/venv /opt/venv

# the server runs as an unprivileged user which cannot change the code. It writes only to its
# home directory, the temporary directory, /uploads and /cache, the mount points of the volumes
# of the uploads and of the cache of pymetadata (SBML4HUMANS_CACHE), which a fresh named volume
# takes the owner of
RUN useradd --create-home --uid 1000 --user-group app \
    && mkdir -p /uploads /cache \
    && chown app:app /uploads /cache
USER app

EXPOSE 1444
CMD ["uvicorn", "sbml4humans.api:api", "--host", "0.0.0.0", "--port", "1444", "--no-access-log"]
