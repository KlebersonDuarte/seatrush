FROM registry.k8s.io/kubectl:v1.38.0@sha256:7e9c684fa950b451d3e0a1a70f58ed5896873280819abdf83987bddbac65e9c5 AS kubectl
FROM docker:29-cli@sha256:cc8dfc3346c62e18fef4a763004e6a4a09edbe23c2796b5a531bc416fea27439 AS docker

FROM node:24.19.0-alpine
RUN apk add --no-cache bash ca-certificates
ADD --checksum=sha256:aee6151561422756b764a4ae28e7f44cda5af5a9eead3cc9985112b1de8d8e0d --chmod=755 \
    https://github.com/kubernetes-sigs/kind/releases/download/v0.33.0/kind-linux-amd64 /usr/local/bin/kind
ADD --checksum=sha256:2c8b89d78dadd8e0b73c8d00a684d5e5e067f622616ef0f6af9b0278638cf504 \
    https://github.com/kubernetes-sigs/metrics-server/releases/download/v0.9.2/components.yaml /manifests/metrics-server.yaml
COPY --from=kubectl /bin/kubectl /usr/local/bin/kubectl
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
WORKDIR /work
ENTRYPOINT ["/work/deploy/cluster.sh"]
