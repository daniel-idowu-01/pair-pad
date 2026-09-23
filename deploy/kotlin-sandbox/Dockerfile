# SUSPENDED - not built or referenced by setup-server.sh. See sandbox.ts's
# "kotlin" comment block and the README for why (kotlinc's cold-start cost)
# and how to reactivate.
#
# Built locally, not pulled - no Docker Official Image exists, and the
# common community image (zenika/kotlin) was unreliable when tested (404s,
# hanging pulls). Installs the official JetBrains compiler on the same
# eclipse-temurin JDK base Java already uses.
FROM eclipse-temurin:21-jdk-alpine

ENV KOTLIN_VERSION=2.0.21

# bash is required - kotlinc's launcher script needs it, unlike most of this
# project's Alpine images.
RUN apk add --no-cache curl bash \
    && curl -fsSL "https://github.com/JetBrains/kotlin/releases/download/v${KOTLIN_VERSION}/kotlin-compiler-${KOTLIN_VERSION}.zip" -o /tmp/kotlinc.zip \
    && unzip -q /tmp/kotlinc.zip -d /opt \
    && rm /tmp/kotlinc.zip \
    && apk del curl

ENV PATH="/opt/kotlinc/bin:${PATH}"
