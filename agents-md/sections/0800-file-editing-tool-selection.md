---
id: file_editing_tool_selection
order: 800
repos: neo, neo-agent-brain, neo-agent-skills, neo-agent-institution, devindex
audiences: maintainer
---
## §file_editing_tool_selection
Use file tools for all file writes: `replace` for targeted edits and appending (no dedicated `append_file` tool exists), and `write_file` for creating or overwriting files. Shell redirection (`>>`, `cat << EOF`) and stream editors (`sed -i`) via `run_shell_command` bypass the tool contract and are disallowed for file edits.
