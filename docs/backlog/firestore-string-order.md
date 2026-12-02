# `starts_with` and the in-memory sort don't follow Firestore's string order

Firestore orders strings by their UTF-8 bytes, which is code point order. Two places in `src/firebase-adapter.ts` disagree with it for strings that mix characters above U+FFFF (emoji) with characters from U+E000 to U+FFFF (private use, fullwidth forms). `compareRelational` already compares strings by UTF-8 bytes.

- **`starts_with` on Firestore.** `applyOperator` sends `>= v` and `< v + "\uf8ff"`. Every string that continues `v` with a code point above U+F8FF sorts after that bound and drops out: emoji and other astral characters, fullwidth letters, CJK compatibility ideographs, and `v + "\uf8ff"` itself. On the emulator, `starts_with "abc"` misses `abc😀`, `abc\uff21` and `abc\uf8ff`. The admin plugin's `listUsers` sends `starts_with` for its `searchOperator`, so a search for `Jo` misses a user named `Jo😀`. `prefixRange` already computes the exact successor; `starts_with` can use it.
- **`sortRows`.** The in-memory sort compares strings with `<`, which is UTF-16 code unit order: `😀` (a surrogate pair, from 0xD83D) sorts before U+E000 in JavaScript and after it in Firestore's `orderBy`.

Each changes results for existing queries, so it's a change of its own.
