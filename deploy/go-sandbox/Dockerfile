# Base image for Go code execution (see GO_RUN_SCRIPT in src/lib/sandbox.ts).
#
# `go build`/`go run` need a writable GOCACHE, and an empty one means the Go
# toolchain compiles most of the standard library from scratch on every run
# (measured ~40-55s for hello-world, and OOM-killed for anything importing
# net/http). This bakes a fully warmed GOCACHE in at build time (`go build
# std`) instead; sandbox.ts copies it into the run's tmpfs, so only the
# user's one file needs compiling at run time.
#
# Built locally, not pulled - no public image has a pre-warmed Go cache. See
# deploy/setup-server.sh and the README's Getting started section.
FROM golang:1.23-alpine

ENV GOCACHE=/opt/gocache-warm \
    GOPATH=/opt/gopath-warm \
    GO111MODULE=off \
    GOFLAGS=-mod=mod

RUN go build std
