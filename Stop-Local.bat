@echo off
setlocal enabledelayedexpansion
set "PID_FILE=%~dp0data\worklog.pid"
set "FLOAT_PID_FILE=%~dp0data\floating.pid"

if exist "%PID_FILE%" (
  set /p WORKLOG_PID=<"%PID_FILE%"
  if defined WORKLOG_PID (
    taskkill /PID !WORKLOG_PID! /F >nul 2>&1
    echo Stopped ai-worklog PID !WORKLOG_PID!.
  )
  del /Q "%PID_FILE%" >nul 2>&1
) else (
  echo No running server PID file found.
)

if exist "%FLOAT_PID_FILE%" (
  set /p FLOAT_PID=<"%FLOAT_PID_FILE%"
  if defined FLOAT_PID (
    taskkill /PID !FLOAT_PID! /F >nul 2>&1
    echo Stopped floating widget PID !FLOAT_PID!.
  )
  del /Q "%FLOAT_PID_FILE%" >nul 2>&1
)
