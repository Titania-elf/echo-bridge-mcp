export const WORKSPACE_TOOLS = [
    {
        name: 'st_workspace_tree',
        description: 'Read a bounded directory tree of the SillyTavern workspace (skips node_modules, .git, secrets.json, .env).',
        inputSchema: {
            type: 'object',
            properties: {
                subpath: { type: 'string', description: 'Optional relative path inside SillyTavern, e.g. "public/scripts/extensions/third-party".' },
                max_depth: { type: 'integer', description: 'Directory recursion depth (1-6, default 3).' },
                max_entries: { type: 'integer', description: 'Max entries to return (10-600, default 200).' },
            },
            additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: 'st_code_search',
        description: 'Search text across the SillyTavern workspace using a regex pattern, optional subpath and glob filter.',
        inputSchema: {
            type: 'object',
            properties: {
                pattern: { type: 'string', description: 'JavaScript regex pattern.' },
                subpath: { type: 'string', description: 'Optional relative directory to scope the search.' },
                glob: { type: 'string', description: 'Optional glob filter, e.g. "*.js" or "*.css".' },
                ignore_case: { type: 'boolean', description: 'Case-insensitive search (default true).' },
                max_matches: { type: 'integer', description: 'Max matches (default 60).' },
                context_lines: { type: 'integer', description: 'Context lines around each match (0-3, default 1).' },
            },
            required: ['pattern'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: 'st_batch_read',
        description: 'Read up to 8 targeted file fragments inside SillyTavern using 1-based inclusive line ranges.',
        inputSchema: {
            type: 'object',
            properties: {
                requests: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            path: { type: 'string', description: 'Relative path inside SillyTavern.' },
                            start_line: { type: 'integer', description: '1-based start line (default 1).' },
                            end_line: { type: 'integer', description: '1-based inclusive end line.' },
                        },
                        required: ['path'],
                        additionalProperties: false,
                    },
                },
            },
            required: ['requests'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: 'st_safe_patch',
        description: 'Apply exact-match text edits to a file inside SillyTavern with automatic recovery snapshot and optional JS syntax verification.',
        inputSchema: {
            type: 'object',
            properties: {
                path: { type: 'string', description: 'Relative path to the file.' },
                edits: {
                    type: 'array',
                    items: {
                        type: 'object',
                        properties: {
                            old_text: { type: 'string', description: 'Exact text to replace.' },
                            new_text: { type: 'string', description: 'Replacement text.' },
                            replace_all: { type: 'boolean', description: 'Replace all occurrences if true.' },
                        },
                        required: ['old_text', 'new_text'],
                        additionalProperties: false,
                    },
                },
                reason: { type: 'string', description: 'Short reason recorded in the recovery snapshot.' },
                verify_js: { type: 'boolean', description: 'Run node --check after editing JS files and auto-rollback on syntax error.' },
            },
            required: ['path', 'edits'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    {
        name: 'st_write_file',
        description: 'Create a new file (or overwrite when overwrite=true) inside SillyTavern with an automatic recovery snapshot.',
        inputSchema: {
            type: 'object',
            properties: {
                path: { type: 'string', description: 'Relative file path inside SillyTavern.' },
                content: { type: 'string', description: 'UTF-8 file content.' },
                overwrite: { type: 'boolean', description: 'Allow overwriting an existing file (default false).' },
                reason: { type: 'string', description: 'Short reason recorded in the recovery snapshot.' },
            },
            required: ['path', 'content'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    {
        name: 'st_rollback_last',
        description: 'Restore the most recent recovery snapshot (or a specific snapshot_id), or list recent snapshots with list_only=true.',
        inputSchema: {
            type: 'object',
            properties: {
                snapshot_id: { type: 'string', description: 'Optional snapshot ID; omit to restore the latest snapshot.' },
                list_only: { type: 'boolean', description: 'List recent snapshots without modifying files.' },
            },
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    {
        name: 'st_git_diff',
        description: 'Read git status and unified diff inside SillyTavern or an extension subpath.',
        inputSchema: {
            type: 'object',
            properties: {
                subpath: { type: 'string', description: 'Optional relative directory containing a git repository.' },
                paths: { type: 'array', items: { type: 'string' }, description: 'Optional file paths to filter diff.' },
                staged: { type: 'boolean', description: 'Show staged diff if true.' },
            },
            additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: 'st_scoped_exec',
        description: 'Run a safe allowlisted command preset without a shell: node_check, npm_build, npm_test, git_status, git_log.',
        inputSchema: {
            type: 'object',
            properties: {
                preset: { type: 'string', enum: ['node_check', 'npm_build', 'npm_test', 'git_status', 'git_log'] },
                subpath: { type: 'string', description: 'Relative working directory inside SillyTavern.' },
                target_file: { type: 'string', description: 'Required when preset is "node_check".' },
            },
            required: ['preset'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: 'st_git_commit_push',
        description: 'Safely stage, commit, and optionally push changes inside a third-party extension directory (public/scripts/extensions/third-party/<name>). Blocks force push and sensitive files.',
        inputSchema: {
            type: 'object',
            properties: {
                subpath: { type: 'string', description: 'Extension directory, e.g. "public/scripts/extensions/third-party/my-plugin".' },
                message: { type: 'string', description: 'Git commit message.' },
                files: { type: 'array', items: { type: 'string' }, description: 'Optional relative file list to stage (defaults to all non-sensitive changes).' },
                push: { type: 'boolean', description: 'Whether to run git push after commit (default false, never force-pushes).' },
                remote: { type: 'string', description: 'Git remote name (default "origin").' },
                branch: { type: 'string', description: 'Optional target branch name.' },
            },
            required: ['subpath', 'message'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    },
];

export const SHELL_TOOL = {
    name: 'st_shell_exec',
    description: 'Execute a shell command inside SillyTavern (ONLY enabled when started with --allow-shell / ECHO_ALLOW_SHELL=1).',
    inputSchema: {
        type: 'object',
        properties: {
            command: { type: 'string', description: 'Shell command to run.' },
            subpath: { type: 'string', description: 'Optional relative working directory.' },
            timeout_ms: { type: 'integer', description: 'Timeout in ms (default 30000, max 120000).' },
        },
        required: ['command'],
        additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
};
export const PRESET_THEME_TOOLS = [
    {
        name: 'list_presets',
        description: 'List all SillyTavern OpenAI/Chat Completion preset JSON files with prompt counts and key parameters.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: 'read_preset',
        description: 'Read a preset outline (parameters + ordered prompts list), or pass identifier to read one prompt in full.',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Preset name (without .json).' },
                identifier: { type: 'string', description: 'Optional prompt identifier or name to read full content.' },
            },
            required: ['name'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: 'update_preset_prompt',
        description: 'Update or create a prompt entry inside a SillyTavern OpenAI preset (creates a recovery snapshot first).',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Preset name (without .json).' },
                identifier: { type: 'string', description: 'Prompt identifier.' },
                prompt_name: { type: 'string', description: 'Display name of the prompt.' },
                role: { type: 'string', enum: ['system', 'user', 'assistant'] },
                content: { type: 'string', description: 'Full prompt text.' },
                enabled: { type: 'boolean', description: 'Enable or disable this prompt in prompt_order.' },
                create_if_missing: { type: 'boolean', description: 'Create new prompt entry if identifier does not exist.' },
            },
            required: ['name', 'identifier'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    {
        name: 'list_themes',
        description: 'List all SillyTavern UI theme JSON files with custom_css lengths.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: 'read_theme_css',
        description: 'Read a SillyTavern theme custom_css and color variables cleanly without raw JSON escaping.',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Theme file name (without .json).' },
            },
            required: ['name'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    {
        name: 'update_theme_css',
        description: 'Safely write custom_css and/or color variables to a SillyTavern theme JSON (creates a recovery snapshot first).',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Theme file name (without .json).' },
                custom_css: { type: 'string', description: 'Full custom CSS string.' },
                colors: { type: 'object', description: 'Optional theme color/layout fields to merge.' },
                create_if_missing: { type: 'boolean', description: 'Create a new theme JSON if it does not exist.' },
            },
            required: ['name'],
            additionalProperties: false,
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
];
