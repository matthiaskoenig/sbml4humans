#!/usr/bin/env bash
set -euo pipefail
source "$BROWSER_BUILD_ROOT/emsdk/emsdk_env.sh" >/dev/null 2>&1
BASE="$BROWSER_BUILD_ROOT/sources"
PREFIX="$BROWSER_BUILD_ROOT/prefix"
emcmake cmake -S "$BASE/sbmlnetwork" -B "$BASE/build-sbmlnetwork" -DCMAKE_INSTALL_PREFIX="$PREFIX" -DCMAKE_BUILD_TYPE=MinSizeRel -DCMAKE_CXX_FLAGS="-fwasm-exceptions -include cmath -include new -ffile-prefix-map=$BROWSER_BUILD_ROOT=/browser-build -ffile-prefix-map=$BROWSER_SDK_ROOT_REAL=/emsdk" -DBUILD_SHARED_LIBS=OFF -DBUILD_STATIC_LIBS=ON -DWITH_ZLIB=OFF -DEXPAT_INCLUDE_DIR="$PREFIX/include" -DEXPAT_LIBRARY="$PREFIX/lib/libexpat.a" -DLIBSBML_INSTALL_PREFIX="$PREFIX" -DLIBSBML_LIBRARY="$PREFIX/lib/libsbml-static.a"
cmake --build "$BASE/build-sbmlnetwork" --parallel 2
cmake --install "$BASE/build-sbmlnetwork"
ANTIMONY_BUILD="${ANTIMONY_SOURCE%/source}/build"
emcmake cmake -S "$ANTIMONY_SOURCE" -B "$ANTIMONY_BUILD" -DCMAKE_INSTALL_PREFIX="$PREFIX" -DCMAKE_BUILD_TYPE=MinSizeRel -DCMAKE_CXX_FLAGS="-fwasm-exceptions -include cmath -include new -ffile-prefix-map=$BROWSER_BUILD_ROOT=/browser-build -ffile-prefix-map=$BROWSER_SDK_ROOT_REAL=/emsdk" -DBUILD_SHARED_LIBS=OFF -DWITH_QTANTIMONY=OFF -DWITH_PYTHON=OFF -DWITH_GTEST=OFF -DWITH_CELLML=OFF -DWITH_CHECK=OFF -DWITH_COMP_SBML=ON -DWITH_LIBSBML_COMPRESSION=OFF -DWITH_LIBSBML_EXPAT=ON -DWITH_LIBSBML_LIBXML=OFF -DWITH_LIBSBML_XERCES=OFF -DWITH_SBML=ON -DWITH_STATIC_SBML=ON -DWITH_SWIG=OFF -DEXPAT_INCLUDE_DIR="$PREFIX/include" -DEXPAT_LIBRARY="$PREFIX/lib/libexpat.a" -DLIBSBML_INCLUDE_DIR="$PREFIX/include" -DLIBSBML_INSTALL_DIR="$PREFIX" -DLIBSBML_LIBRARY="$PREFIX/lib/libsbml-static.a" -DSBMLNETWORK_LIBRARY="$PREFIX/lib/libsbmlnetwork-static.a" -DSBMLNETWORK_INCLUDE_DIR="$PREFIX/include"
cmake --build "$ANTIMONY_BUILD" --parallel 2
cmake --install "$ANTIMONY_BUILD"
OUT="$BROWSER_OUTPUT"
em++ -Oz -DNDEBUG -fwasm-exceptions -ffile-prefix-map="$REPO_ROOT"=/sbml4humans -ffile-prefix-map="$BROWSER_BUILD_ROOT"=/browser-build -ffile-prefix-map="$BROWSER_SDK_ROOT_REAL"=/emsdk -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=worker -sSTACK_SIZE=8388608 -sINITIAL_MEMORY=33554432 -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=1073741824 -I"$PREFIX/include" "$REPO_ROOT/scripts/browser/antimony-scope.cpp" "$PREFIX/lib/libantimony.a" "$PREFIX/lib/libsbmlnetwork-static.a" "$PREFIX/lib/libsbml-static.a" "$PREFIX/lib/libexpat.a" -o "$OUT/antimony.mjs" -sEXPORTED_FUNCTIONS=_loadSBMLFile,_loadSBMLString,_clearPreviousLoads,_getAntimonyString,_getCompSBMLString,_getNumModules,_getNthModuleName,_getLastError,_getWarnings,_freeAll,_s4h_check_scope,_malloc,_free -sEXPORTED_RUNTIME_METHODS=ccall,FS
