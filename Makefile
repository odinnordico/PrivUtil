BUILD_SHA_SHORT := $(shell git rev-parse --short HEAD 2>/dev/null)
BUILD_VERSION := $(shell git describe --tags --exact-match 2>/dev/null || echo dev-$(BUILD_SHA_SHORT))
# Derive from the commit date for reproducible builds; fall back to today.
BUILD_DATE ?= $(shell git show -s --format=%cd --date=format:%Y-%m-%d HEAD 2>/dev/null || date -u +%Y-%m-%d)
GOHOSTOS ?= $(shell go env GOHOSTOS)
GOHOSTARCH ?= $(shell go env GOHOSTARCH)

LD_FLAGS = -X 'main.BuildTime=$(BUILD_DATE)' \
           -X 'main.Version=$(BUILD_VERSION)'


.PHONY: all build build-web build-go run clean proto test test-backend test-frontend test-coverage lint lint-backend lint-frontend

# Default target
all: build

# Generate Protocol Buffers
proto:
	# Backend Protobuf (messages + connect-go service bindings)
	protoc --go_out=. --go_opt=paths=source_relative \
		--connect-go_out=. --connect-go_opt=paths=source_relative \
		proto/privutil.proto
	# Frontend Protobuf
	cd web && npm install && \
	protoc --plugin=./node_modules/.bin/protoc-gen-ts_proto \
		--ts_proto_out=src/proto \
		--ts_proto_opt=outputServices=nice-grpc,outputServices=generic-definitions,esModuleInterop=true,env=browser \
		--proto_path=../ proto/privutil.proto

# Build Frontend
build-web:
	cd web && npm ci && npm run build

# Build Backend (embeds frontend)
build-go: build-web
	# Ensure the embedded directory exists and is populated
	mkdir -p internal/server/dist
	cp -r web/dist/* internal/server/dist/
	go build -ldflags "$(LD_FLAGS)" -v -tags=manual -o privutil ./cmd/privutil/main.go

# Build everything
build: clean build-go

# Run the application
run: build
	./privutil

# Clean build artifacts
clean:
	rm -f privutil privutil.exe
	rm -rf web/dist/*
	rm -rf internal/server/dist/*
	rm -rf web/node_modules

# Run all tests
test: build test-backend test-frontend

# Run backend tests
test-backend: build
	go test -v -tags=manual -cover ./...

# Run frontend tests with the coverage gate enforced (thresholds in web/vitest.config.ts)
test-frontend: build
	cd web && npm ci && npm run test:coverage

# Run tests with coverage reports
test-coverage: test
	@echo "=== Backend Coverage ==="
	go test -tags=manual -coverprofile=coverage.out ./internal/api/...
	go tool cover -func=coverage.out | grep total
	go tool cover -html=coverage.out -o coverage.html
	@echo "\n=== Frontend Coverage ==="
	cd web && npm ci && npm run test:coverage

# Run all linters
lint: lint-backend lint-frontend

# Run Go linters
lint-backend: build
	go vet ./...
	@unformatted=$$(gofmt -l $$(git ls-files '*.go')); \
	if [ -n "$$unformatted" ]; then \
		echo "gofmt: the following files need formatting (run 'gofmt -w'):"; \
		echo "$$unformatted"; \
		exit 1; \
	fi

# Run frontend linters
lint-frontend: build
	cd web && npm ci && npm run lint
