FROM golang:1.27-alpine AS builder
WORKDIR /src
ENV GOTOOLCHAIN=auto
COPY core ./core
COPY addon ./addon
COPY probe ./probe
RUN cd addon && CGO_ENABLED=0 go build -ldflags="-s -w" -o /out/jafar-addon .
# Probes for both CPUs: one runs in this container, the matching one is
# uploaded to remote servers over SSH.
RUN cd probe && for a in amd64 arm64; do \
      CGO_ENABLED=0 GOOS=linux GOARCH=$a go build -trimpath -ldflags="-s -w" -o /out/probes/sni-probe-linux-$a . ; \
    done

FROM alpine:3.21
RUN adduser -D -H -s /sbin/nologin jafar && mkdir -p /var/lib/jafar /opt/jafar/web && chown -R jafar:jafar /var/lib/jafar /opt/jafar
COPY --from=builder /out/jafar-addon /opt/jafar/jafar-addon
COPY --from=builder /out/probes /opt/jafar/probes
COPY src-tauri/resources/sni-db.json /opt/jafar/sni-db.json
COPY src-tauri/resources/asn/ip2asn-v4-u32.tsv.gz /opt/jafar/ip2asn-v4-u32.tsv.gz
COPY dist-web /opt/jafar/web
USER jafar
EXPOSE 34822
ENTRYPOINT ["/opt/jafar/jafar-addon", "--web-dir", "/opt/jafar/web", "--data-dir", "/var/lib/jafar"]
