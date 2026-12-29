Selected Codex App Server methods for `@openai/codex` 0.180.0.

From `server_api`, generate the upstream schema using the installed workflow runtime.

```sh
live-workflow-runtime/node_modules/.bin/codex app-server generate-json-schema --experimental --out /tmp/yp-live-workflow-codex-app-server-schema
```

The bridge enables experimental APIs for `thread/settings/update`. Check the selected methods
against the generated client and server request and notification schemas on each upgrade.
The synthetic workflow notifications originate in the bridge.
