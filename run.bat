@echo off
rem Neck curve prototype: start a local web server (this PC only) and open it in the browser.
rem Stop: press Ctrl+C in this window, then close it.
set PORT=8793
cd /d "%~dp0"
echo Open: http://localhost:%PORT%/
start "" "http://localhost:%PORT%/"
python serve.py %PORT%
