# Base image for Go code execution (see GO_RUN_SCRIPT in src/lib/sandbox.ts).
#
# `go build`/`go run` need a writable GOCACHE, which the sandbox's read-only
# root filesystem can't provide - so the sandbox points GOCACHE at its
# per-run writable /tmp tmpfs instead. But an empty GOCACHE means the Go
# toolchain compiles most of the standard library from scratch on every
# single run: measured at ~40-55s for a hello-world, and OOM-killed outright
# under this project's normal per-run memory limits when the program imports
# anything from the crypto/net stack (e.g. net/http).
#
# This image bakes a fully warmed GOCACHE in at build time instead (`go
# build std` compiles and caches the entire standard library once, here).
# sandbox.ts copies that warm cache into the run's tmpfs before compiling the
# user's program, so only their one small file needs compiling at run time -
# that copy plus compile is ~4-6s total, comparable to this project's other
# compiled languages (C++, C#).
#
# Not pulled from a registry like this project's other language images
# (there's no public image with a pre-warmed Go cache) - built locally
# instead, see the "Building the Go sandbox image" step in
# deploy/setup-server.sh and in the README's Getting started section.
FROM golang:1.23-alpine

ENV GOCACHE=/opt/gocache-warm \
    GOPATH=/opt/gopath-warm \
    GO111MODULE=off \
    GOFLAGS=-mod=mod

RUN go build std
