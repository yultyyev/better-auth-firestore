# Strings compared in memory don't follow Firestore's order

Firestore orders strings by their UTF-8 bytes, which is code point order. Three places in `src/firebase-adapter.ts` disagree with it for strings that mix characters above U+FFFF (emoji) with characters from U+E000 to U+FFFF (private use, fullwidth forms):

- **`starts_with` on Firestore.** `applyOperator` sends `>= v` and `< v + ""`. Every string that continues `v` with a code point above U+F8FF sorts after that bound and drops out: emoji and other astral characters, fullwidth letters, CJK compatibility ideographs, and `v + ""` itself. On the emulator, `starts_with "abc"` misses `abc😀`, `abcＡ` and `abc`. The admin plugin's `listUsers` sends `starts_with` for its `searchOperator`, so a search for `Jo` misses a user named `Jo😀`. `prefixRange` already computes the exact successor; `starts_with` can use it.
- **Ranges checked in memory.** `compareRelational` compares strings with `<`, which is UTF-16 code unit order: `😀` (a surrogate pair, from 0xD83D) sorts before U+E000 in JavaScript and after it in Firestore. This applies to every string range `planGroup` leaves to memory, including a bound of 1,500 bytes or more.
- **`sortRows`.** The in-memory sort uses the same `<`, so it differs from Firestore's `orderBy` on such strings.

A code point comparison (or `Buffer.compare` on UTF-8) fixes the last two. Each changes results for existing queries, so it's a change of its own. Raised by Codex on the 1,500-byte values PR.
