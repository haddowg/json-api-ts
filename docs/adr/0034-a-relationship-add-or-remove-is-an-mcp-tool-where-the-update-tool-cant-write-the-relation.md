# A relationship add or remove is an MCP tool where the update tool can't write the relation, and a replacement never is

MCP agents wrote a to-many through the update tool, which replaces the whole list, so relationship endpoints never became tools. A relation the server leaves out of the update request then had no write at all. A to-many's add and remove become `<type>_<relation>_add` and `<type>_<relation>_remove` tools when the update request leaves the relation out, or when the operation asks for one with `x-mcp`. A relationship `PATCH` never becomes a tool: the server documents it only for a relation the update request takes, so the update tool already makes the same replacement, and a second tool for it would give an agent two ways to do one thing.

## Consequences

- A relation the update tool writes has no add or remove tool unless its operations ask for one, which keeps the tool list short. Its update argument says that the list replaces every member and that a read may show only the first page, and names the add and remove tools when the catalogue has them, so an agent that read one page of a long relation knows not to send that page back as the whole list.
- A to-one has no relationship tool. The update tool sets it or clears it.
- Every write tool takes a member the same way: an id, `{ id, pivot }` where the write stores values on the membership, or `{ type, id }` with any pivot for a polymorphic relation. Create and update took plain ids for a pivot relation that isn't polymorphic, and could not send its pivot, so the model format moved to 5 and a format 4 model keeps the ids its schemas describe.
- An add on a relation with pivot fields updates the values of a member already present. The add tool's `members` description says so, since it is the only tool that changes one member's values without replacing the list.
