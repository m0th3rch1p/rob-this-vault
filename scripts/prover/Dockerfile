# Kani, a model checker for Rust. Used by scripts/prove.sh only.
FROM rust:1.96.0-slim-trixie
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gcc libc6-dev && rm -rf /var/lib/apt/lists/*
ENV KANI_HOME=/opt/kani
RUN cargo install --locked kani-verifier --version 0.69.0 && cargo kani setup && rm -rf /usr/local/cargo/registry && chmod -R a+rwX /opt/kani /usr/local/rustup /usr/local/cargo
WORKDIR /work
