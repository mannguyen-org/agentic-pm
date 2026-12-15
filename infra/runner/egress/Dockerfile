# RUN-05 · Proxy egress (Squid) cho runner: chỉ CONNECT :443 tới allowlist, chặn IP nội bộ.
FROM alpine:3.22
RUN apk add --no-cache squid \
  && rm -f /etc/squid/squid.conf
COPY squid.conf /etc/squid/squid.conf
COPY entrypoint.sh /usr/local/bin/egress-entrypoint
RUN chmod 0755 /usr/local/bin/egress-entrypoint
USER squid
EXPOSE 3128
ENTRYPOINT ["/usr/local/bin/egress-entrypoint"]
