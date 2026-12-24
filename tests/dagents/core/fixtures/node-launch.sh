#!/usr/bin/env bash
# Starts node as the bash wrapper does: DAGENTS_WRAPPER_PID names this shell,
# which exec turns into node. No start is exported: field 22 of
# /proc/$$/stat changes across exec, so node reads it afterwards.
export DAGENTS_WRAPPER_PID=$$
exec node "$@"
