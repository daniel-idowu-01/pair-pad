# SUSPENDED - not currently built or referenced by setup-server.sh. See the
# "kotlin" comment block in src/lib/sandbox.ts and the README's language
# section for why (kotlinc's cold-start cost makes every run take ~20-30s+
# regardless of program size, worse than any other language in this
# sandbox) and how to reactivate.
#
# Base image for Kotlin code execution, built locally rather than pulled -
# there is no Docker Official Image, and the commonly-referenced community
# image (zenika/kotlin) turned out to be unreliable when this was tested
# (tags 404ing, pulls hanging indefinitely). This installs the official
# JetBrains kotlinc compiler distribution on top of the same eclipse-temurin
# JDK base already used for Java, matching this project's general preference
# for official/verifiable sources over unmaintained third-party images.
FROM eclipse-temurin:21-jdk-alpine

ENV KOTLIN_VERSION=2.0.21

# bash is a hard requirement, not just a convenience - kotlinc's own launcher
# script is a bash script (confirmed: fails with "env: 'bash': No such file
# or directory" under Alpine's default ash/busybox sh without it), so unlike
# most of this project's Alpine images it can't be left out.
RUN apk add --no-cache curl bash \
    && curl -fsSL "https://github.com/JetBrains/kotlin/releases/download/v${KOTLIN_VERSION}/kotlin-compiler-${KOTLIN_VERSION}.zip" -o /tmp/kotlinc.zip \
    && unzip -q /tmp/kotlinc.zip -d /opt \
    && rm /tmp/kotlinc.zip \
    && apk del curl

ENV PATH="/opt/kotlinc/bin:${PATH}"
