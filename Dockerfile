# ==============================================================================
# Build Stage
# ==============================================================================
FROM golang:1.27.5-alpine@sha256:373193bcdbf03ded14f4fce730caddd5fd877bebf719d7829c50a75589e45c8d AS builder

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

# ==============================================================================
# Production Runtime Stage (Hardened, Non-Root, Minimal)
# ==============================================================================
FROM alpine:3.24@sha256:f59abe656b692d901e184be3445e084786602108599d2a51d229c0f5a48c71bf AS runtime

# The base image is pinned by digest for reproducibility, so a security fix
# published after that digest was cut is not in it. Upgrading the packages
# here picks the fix up at build time; the scan that follows every build is
# what catches a base that has fallen behind. It only works if this layer is
# not reused from cache, so the CI action always rebuilds the stage named
# runtime (no-cache-filters: runtime). busybox 1.37.0-r32 and OpenSSL
# 3.5.10-r0 reached the f59abe base this way.
RUN apk --no-cache upgrade

# Create non-root system user and group (UID 10001)
RUN addgroup -g 10001 -S linkup && \
    adduser -u 10001 -S linkup -G linkup && \
    mkdir -p /data && \
    chown -R linkup:linkup /data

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
  CMD ["wget", "--no-verbose", "--tries=1", "--spider", "http://127.0.0.1:3464/healthz"]

ENTRYPOINT ["/usr/local/bin/linkup"]
