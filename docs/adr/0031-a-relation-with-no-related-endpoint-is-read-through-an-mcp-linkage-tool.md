# A relation with no related endpoint is read through an MCP linkage tool

MCP agents read a relation's members through its related read, so relationship endpoints never became tools. A relation the server serves only at its relationship endpoint then had no read at all. The relationship read becomes a `<type>_<relation>_linkage` tool for such a relation and for no other, so each readable relation has exactly one tool that reads it and an agent never has to choose between two.
