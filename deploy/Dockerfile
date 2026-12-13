FROM golang:1.27-alpine AS builder
WORKDIR /src
ENV GOTOOLCHAIN=auto
COPY core ./core
COPY addon ./addon
RUN cd addon && CGO_ENABLED=0 go build -ldflags="-s -w" -o /out/jafar-addon .

FROM alpine:3.21
RUN adduser -D -H -s /sbin/nologin jafar && mkdir -p /var/lib/jafar /opt/jafar/web && chown -R jafar:jafar /var/lib/jafar /opt/jafar
COPY --from=builder /out/jafar-addon /opt/jafar/jafar-addon
COPY dist-web /opt/jafar/web
USER jafar
EXPOSE 34822
ENTRYPOINT ["/opt/jafar/jafar-addon", "--web-dir", "/opt/jafar/web", "--data-dir", "/var/lib/jafar"]
