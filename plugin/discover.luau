--!strict
-- Where the add-in listens (`docs/protocol.md`, Discovery): `GAUDI_ADDIN_URL` and
-- `GAUDI_ADDIN_TOKEN` when both are set, else the add-in's `%LOCALAPPDATA%\Gaudi\addin.json`.
-- A plugin reads neither the environment nor a file outside its workspace, so a small process
-- prints them (`discover.command`) and `discover.parse` reads what it printed.

local json = require("./json")

local discover = {}

export type Endpoint = { url: string, token: string }

-- Prints `KEY=value` lines for the two variables when both are set, else the discovery file.
local WINDOWS = "$u = $env:GAUDI_ADDIN_URL; $t = $env:GAUDI_ADDIN_TOKEN; "
    .. 'if ($u -and $t) { "GAUDI_ADDIN_URL=$u"; "GAUDI_ADDIN_TOKEN=$t" } '
    .. "else { Get-Content -Raw -LiteralPath (Join-Path $env:LOCALAPPDATA 'Gaudi\\addin.json') }"

-- The process that prints them. The add-in runs on Windows only, so elsewhere (WSL, the fake
-- add-in) only the variables count.
function discover.command(platform: string): ProcessSpec
    if platform == "windows" then
        return {
            program = "powershell.exe",
            args = { "-NoProfile", "-NonInteractive", "-Command", WINDOWS },
            timeout = 10,
        }
    end
    return { program = "env", timeout = 10 }
end

-- The endpoint in the process's output: the variables, or the discovery file of protocol 1.
function discover.parse(output: string): Endpoint?
    local file = json.decode(output)
    if type(file) == "table" then
        if file.protocol ~= 1 or type(file.port) ~= "number" or type(file.token) ~= "string" then
            return nil
        end
        return { url = `http://127.0.0.1:{file.port}`, token = file.token }
    end
    local lines = "\n" .. output
    local url = string.match(lines, "\nGAUDI_ADDIN_URL=([^\r\n]+)")
    local token = string.match(lines, "\nGAUDI_ADDIN_TOKEN=([^\r\n]+)")
    if not url or not token then
        return nil
    end
    return { url = (string.gsub(url, "/+$", "")), token = token }
end

return discover
