# ==============================================================================
# Build Stage
# ==============================================================================
FROM golang:1.27.5-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS builder

# The selected image is the compiler: never silently download another toolchain.
ENV GOTOOLCHAIN=local

WORKDIR /build

# Install security certificates & build essentials
RUN apk add --no-cache ca-certificates tzdata

# Cache Go dependencies
COPY go.mod go.sum ./
RUN go mod download

# Copy source code
COPY . .

# Compile optimized static Go binary (pure Go, CGO disabled)
ARG TARGETOS
ARG TARGETARCH
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} go build \
    -ldflags="-s -w -extldflags '-static'" \
    -trimpath \
    -o /build/bin/linkup ./cmd/linkup

# Build a small filesystem for the static binary. Preserve volume ownership,
# the named account and a writable temp directory without shipping a shell.
RUN mkdir -p /rootfs/etc /rootfs/data /rootfs/home/linkup /rootfs/tmp && \
    printf 'linkup:x:10001:10001:LinkUp:/home/linkup:/sbin/nologin\n' > /rootfs/etc/passwd && \
    printf 'linkup:x:10001:\n' > /rootfs/etc/group && \
    chown 10001:10001 /rootfs/data /rootfs/home/linkup && \
    chmod 1777 /rootfs/tmp

FROM scratch AS runtime

COPY --from=builder /rootfs/ /
# Import CA certs & timezone data from builder
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=builder /usr/share/zoneinfo /usr/share/zoneinfo
COPY --from=builder /build/bin/linkup /usr/local/bin/linkup

# Switch to non-root user
USER linkup:linkup

# Storage volume for SQLite database
VOLUME ["/data"]

EXPOSE 3464

ENV LINKUP_PORT=3464 \
    LINKUP_HOST=0.0.0.0 \
    LINKUP_DB_PATH=/data/linkup.db

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["/usr/local/bin/linkup", "--healthcheck"]

ENTRYPOINT ["/usr/local/bin/linkup"]
