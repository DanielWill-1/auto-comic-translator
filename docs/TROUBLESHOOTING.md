# Troubleshooting

## Setup

If you set up by hand, "run `setup.bat` again" below means running the setup commands again.

| Problem | What to do |
|---|---|
| "Windows protected your PC" / security warning | Expected for unsigned scripts: **More info → Run anyway**, or **Run** |
| Antivirus blocks or removes a script | Check the file against the copy on GitHub, allow the folder, or follow [`SETUP_DETAILS.md`](SETUP_DETAILS.md) by hand |
| Setup stopped half-way | Run `setup.bat` again; it continues where it stopped |
| A download stops moving | **Ctrl+C**, close the window, run `setup.bat` again |
| "uv was installed but cannot be found" | Close the window and run `setup.bat` again |
| Errors about long paths or locked files | Move the folder to a short path outside OneDrive, such as `C:\AutoComicTranslator`, and run setup again |
| Self-test fails | Read the line above the failure, then run `setup.bat` again |

## Starting the server

| Problem | What to do |
|---|---|
| "Setup has not been completed yet" | Run `setup.bat` first |
| "Port 8000 is already in use" or the server does not start | It may already be running in another window. Otherwise another program uses the port: close it |
| The window closes at once | Open `data\backend.log` and read the last lines |
| <http://127.0.0.1:8000/ready> shows `"translation_ready": false` | Run `setup.bat` again |
| A language is marked "(not installed)" in the popup | Run `setup.bat` again |

## Docker

| Problem | What to do |
|---|---|
| `docker` is not recognised | Install Docker Desktop, then open a new PowerShell window |
| `docker` says it cannot connect to the Docker engine or daemon | Start Docker Desktop and wait until it says it is running |
| "ports are not available" for `127.0.0.1:8000` | Another program uses the port, usually the server from `start-backend.bat` or `backend.serve`: close it |
| Setup or the server stops suddenly, exit code 137 | Usually too little memory: close other programs and containers. With WSL 2 the limit is `memory=` in `%UserProfile%\.wslconfig` |
| Setup stopped half-way | Run `docker compose run --rm setup` again |
| `/ready` shows `"translation_ready": false`, or a language is "(not installed)" | Run `docker compose run --rm setup` |
| An update changed nothing | Rebuild: `docker compose run --rm --build setup`, then `docker compose up -d` |
| The test page still runs after `docker compose down` | Use `docker compose --profile testpage down` |
| Anything else | `docker compose logs --tail 50 server` |

## In the browser

| Problem | What to do |
|---|---|
| The pill says **Offline** | Start the server (`start-backend.bat` or `python -m backend.serve`), then press the pill |
| Nothing happens on a site | Open the popup there and press **Enable on this site**. Only images of at least 300 × 300 pixels count as comic pages |
| **Image server not allowed** | Press **Update image servers** in the popup |
| **Image can't be read** | That site's image server refuses requests from extensions; it cannot be translated |
| The first page takes a long time | The models load on first use; later pages are faster |
| Every page is slow | Choose the source language instead of **Auto detect**, or turn on **Fast mode** |
| Translations look wrong for names | Add them under **Names and terms** |
| The original text shows through | Only plain, one-colour bubbles are cleaned; everything else keeps a dark box |
| Broken after an update | Run `setup.bat`, restart the server, press **Reload** on the extension, refresh the tab |

## Reporting a problem

Open an issue on GitHub with: what you did, what you expected, what happened, your Windows
and browser versions, and the last lines of `data\backend.log`. The log holds no comic text,
but check it before posting: error messages can contain folder paths with your user name.
