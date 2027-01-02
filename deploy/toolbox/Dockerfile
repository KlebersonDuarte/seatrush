FROM registry.k8s.io/kubectl:v1.37.4@sha256:ffa73f706fa1bd37dee6b5300670334b0275a8754ac263f7623b1ff51e219c21 AS kubectl
FROM docker:29-cli@sha256:cc8dfc3346c62e18fef4a763004e6a4a09edbe23c2796b5a531bc416fea27439 AS docker

FROM scratch AS kind-amd64
ADD --checksum=sha256:aee6151561422756b764a4ae28e7f44cda5af5a9eead3cc9985112b1de8d8e0d --chmod=755 \
    https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64 /kind

FROM scratch AS kind-arm64
ADD --checksum=sha256:20022bee6cfcd5086cb7234d218e3454e6090022f2a8f55d1fa7fcf42c3867a2 --chmod=755 \
    https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-arm64 /kind

FROM kind-$TARGETARCH AS kind

FROM node:24.19.0-alpine
RUN apk add --no-cache bash ca-certificates
ADD --checksum=sha256:2c8b89d78dadd8e0b73c8d00a684d5e5e067f622616ef0f6af9b0278638cf504 \
    https://github.com/kubernetes-sigs/metrics-server/releases/download/v0.9.2/components.yaml /manifests/metrics-server.yaml
COPY --from=kind /kind /usr/local/bin/kind
COPY --from=kubectl /bin/kubectl /usr/local/bin/kubectl
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
WORKDIR /work
ENTRYPOINT ["/work/deploy/cluster.sh"]
