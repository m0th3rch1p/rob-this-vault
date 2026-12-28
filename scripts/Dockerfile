# Build and test toolchain for the contracts. Every input is pinned.
FROM rust:1.96.0-trixie

RUN rustup component add rustfmt clippy && rustup target add wasm32v1-none

# The digests are those of the official release, for Intel/AMD and for ARM (Apple Silicon).
ARG STELLAR_CLI_VERSION=30.1.0
RUN set -eu; \
    case "$(dpkg --print-architecture)" in \
      amd64) arch=x86_64; sha=3b63e324c205273d06bced9a629b8b797b39bd160c75badfc261cebf0fcba67b ;; \
      arm64) arch=aarch64; sha=d2cd5fae943762bd0546e76c533e73e6948d1e6bd6f07b64d5dd016cce88eb4f ;; \
      *) echo "No stellar-cli build is pinned for this processor." >&2; exit 1 ;; \
    esac; \
    curl -sSfL --retry 3 -o /tmp/stellar-cli.tar.gz \
      "https://github.com/stellar/stellar-cli/releases/download/v${STELLAR_CLI_VERSION}/stellar-cli-${STELLAR_CLI_VERSION}-${arch}-unknown-linux-gnu.tar.gz"; \
    echo "$sha  /tmp/stellar-cli.tar.gz" | sha256sum -c -; \
    tar -xzf /tmp/stellar-cli.tar.gz -C /usr/local/bin stellar; \
    rm /tmp/stellar-cli.tar.gz; \
    apt-get update; apt-get install -y --no-install-recommends libdbus-1-3 libudev1; \
    rm -rf /var/lib/apt/lists/*
