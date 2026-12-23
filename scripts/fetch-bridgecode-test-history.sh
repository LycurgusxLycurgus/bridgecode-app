#!/bin/sh
# Migration tests archive these historical builds, which predate the public main branch.
# Download only missing snapshots without changing HEAD, branches, tags or the working tree.
set -eu
set --
for revision in \
  36fb4d898a76653fa2f380eca6c2743bfd87ea28 \
  6db090f107b4e96454c44ca661d134242e68bb9e \
  61cc73157f193ae93fc5b170b2312c1184c3cad6 \
  1ada8ee9d8aa467b58d87ab700deeb19e07612cb \
  e8548b922046e725d667cf6c15e12ac7a99de8ce \
  2d4585f571389dd35c951d83b56423f9d2caab81 \
  993b6b5ac324f538f9f8d67aa2e6ecde45e669d3 \
  7f36d4f004c960529af077d9499be02ebb8859b3 \
  186ad37ddb56b81f05a4fcec3c1d2f6ddaeb4245 \
  3edfcf0dca6f2e787df3edb5fc4f591d55a5c5d9 \
  7d1c00b5e3bdef46c85f5a37455ba2c3dc556e46 \
  b3e1ff815d3f9dd0ecd4840fd019222aa41928df \
  d05fe25fd2914fc8639bb77e3048ccd6846d8b88
do
  if ! git cat-file -e "$revision^{commit}" 2>/dev/null; then
    set -- "$@" "$revision"
  fi
done
if [ "$#" -gt 0 ]; then
  git fetch --no-tags --no-write-fetch-head --depth=1 https://github.com/LycurgusxLycurgus/bridgecode-app.git "$@"
fi
