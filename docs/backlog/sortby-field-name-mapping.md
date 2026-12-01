# `sortBy.field` is never mapped to its configured field name

The adapter factory hands `findMany` the schema field name in `sortBy.field`. `where` fields and data keys arrive already mapped. The Mongo adapter maps the sort field itself, with `getFieldName({ field: sortBy.field, model: modelKey })`. This adapter doesn't.

With a custom `fieldName` such as `user.fields.image: "avatar"`:
- Firestore orders by `image`, which no document has.
- The in-memory sort reads `row.image`, which is never set.

Either way, sorting by that field is wrong.
