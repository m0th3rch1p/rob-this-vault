# Build and test toolchain for the contracts. Every input is pinned.
FROM rust:1.96.0-trixie

ARG STELLAR_CLI_VERSION=30.1.0
ARG STELLAR_CLI_SHA256=3b63e324c205273d06bced9a629b8b797b39bd160c75badfc261cebf0fcba67b

RUN rustup component add rustfmt clippy && rustup target add wasm32v1-none

ADD --checksum=sha256:${STELLAR_CLI_SHA256} \
    https://github.com/stellar/stellar-cli/releases/download/v${STELLAR_CLI_VERSION}/stellar-cli-${STELLAR_CLI_VERSION}-x86_64-unknown-linux-gnu.tar.gz \
    /tmp/stellar-cli.tar.gz
RUN tar -xzf /tmp/stellar-cli.tar.gz -C /usr/local/bin stellar \
    && rm /tmp/stellar-cli.tar.gz \
    && apt-get update && apt-get install -y --no-install-recommends libdbus-1-3 libudev1 \
    && rm -rf /var/lib/apt/lists/*
