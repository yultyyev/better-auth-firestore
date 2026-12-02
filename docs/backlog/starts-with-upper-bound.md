# `starts_with` misses values whose next character sorts above U+F8FF

`applyOperator` sends `starts_with v` as `>= v` and `< v + ""`. Firestore orders strings by their UTF-8 bytes, so every string that continues `v` with a code point above U+F8FF sorts after the bound and drops out: emoji and other astral characters, fullwidth letters (U+FF00–U+FFEF), CJK compatibility ideographs and `v + ""` itself. On the emulator, `starts_with "abc"` misses `abc😀`, `abcＡ` and `abc`.

The admin plugin's `listUsers` sends `starts_with` for its `searchOperator`, so a search for `Jo` misses a user named `Jo😀`. `prefixRange` already computes the exact successor (the prefix with its last code point incremented); `starts_with` can use it too. That changes what short `starts_with` queries return, so it is its own change.
