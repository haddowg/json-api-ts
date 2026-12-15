# A relation's write input is typed per write, and a write that leaves it out refuses it

A server's create and update requests each list only the relations that write may set, and an update narrows a to-one to `null` where it may clear the relation but never point it at another resource. The codegen merged both requests into one entry per relation, so an update input took a reference the server always refuses. The descriptor now names the writes that take only `null` for a to-one (`nullOnlyOn`) and the writes that don't take the relation at all (`refusedOn`), beside `nonNullOn` and `nonEmptyOn`, and the client types each write's input from them. Flags naming the restricted writes leave an older or hand-written descriptor reading as it did, which one map of what each write accepts would not.

## Consequences

- An input that sets a relation its write's request leaves out stops compiling once the client is regenerated. The server already refused or ignored that linkage.
- A server may let an update clear a to-one it won't re-point while its document still leaves that relation out of the update request. The generated update then refuses `null` for it until the document comes from a server that lists the relation with its linkage narrowed to `null`.
- A to-one's relationship `set` is typed from the same `update` flags, on the accessor, in an atomic batch and in the query mutation, because a relationship `PATCH` is an update of the relation and the server gates both alike. The codegen does not record the `PATCH` body's own narrowing. It warns when the two differ, and `set` then follows the update request.
- The MCP update tool reads the same narrowing from the request. It gives the relation no argument of its own and offers it only as a value of `clear`, since a tool argument left `null` means "not given" and an argument that takes nothing else would offer nothing to send.
