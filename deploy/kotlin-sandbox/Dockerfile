FROM eclipse-temurin:21-jdk-alpine

ENV KOTLIN_VERSION=2.0.21

RUN apk add --no-cache curl bash \
    && curl -fsSL "https://github.com/JetBrains/kotlin/releases/download/v${KOTLIN_VERSION}/kotlin-compiler-${KOTLIN_VERSION}.zip" -o /tmp/kotlinc.zip \
    && unzip -q /tmp/kotlinc.zip -d /opt \
    && rm /tmp/kotlinc.zip \
    && apk del curl

ENV PATH="/opt/kotlinc/bin:${PATH}"
