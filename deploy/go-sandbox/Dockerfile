# Bakes a warmed GOCACHE in at build time; a cold one recompiles the standard library on every run.
FROM golang:1.23-alpine

ENV GOCACHE=/opt/gocache-warm \
    GOPATH=/opt/gopath-warm \
    GO111MODULE=off \
    GOFLAGS=-mod=mod

RUN go build std
