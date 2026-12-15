worker_processes 1;
pid /tmp/nginx.pid;
error_log /dev/stderr warn;
daemon off;

events { worker_connections 64; }

http {
    # No access log: request lines contain the secret path.
    access_log off;
    server_tokens off;
    client_max_body_size 64m;
    client_body_temp_path /tmp/nginx_body;
    proxy_temp_path /tmp/nginx_proxy;

    # Ingress prefix. Home Assistant sets X-Ingress-Path itself until 2027.12;
    # older versions pass a client's X-Forwarded-Prefix through, so it is only
    # the fallback. Anything but an Ingress path is discarded.
    map $http_x_ingress_path $ingress_prefix_raw {
        ""      $http_x_forwarded_prefix;
        default $http_x_ingress_path;
    }
    map $ingress_prefix_raw $ingress_prefix {
        "~^/api/hassio_ingress/[A-Za-z0-9_-]+$" $ingress_prefix_raw;
        default "";
    }

    server {
        listen 8766;

        # Claude connector URL: https://<host>/<path_secret>/mcp
        # nginx adds the bearer token and rewrites Host to loopback, which the
        # upstream server's DNS-rebinding check requires.
        location = /__PATH_SECRET__/mcp {
            proxy_pass http://127.0.0.1:8765/mcp;
            proxy_http_version 1.1;
            proxy_set_header Host 127.0.0.1:8765;
            proxy_set_header Authorization "Bearer __MCP_TOKEN__";
            proxy_set_header Connection "";
            proxy_set_header Origin "";
            proxy_buffering off;
            proxy_cache off;
            proxy_read_timeout 3600s;
            proxy_send_timeout 3600s;
        }

        location / { return 404; }
    }

    # Home Assistant Ingress target: Settings > Apps > WhatsApp MCP > Open Web UI.
    # Serves only the upstream pairing page; /mcp is not reachable from here.
    server {
        listen 8099;
        allow 172.30.32.2;
        deny all;
        # Redirects carry no host; Ingress rewrites only path-absolute ones.
        absolute_redirect off;

        location = / { return 303 $ingress_prefix/pair; }

        # Shown while the upstream server is down (e.g. WhatsApp unreachable and
        # run.sh is backing off). The refresh goes to the pairing page, never
        # back to a failed form POST.
        location @starting {
            default_type text/html;
            return 503 '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="10;url=$ingress_prefix/pair"><title>WhatsApp MCP</title></head><body style="font-family:sans-serif;max-width:32em;margin:3em auto;padding:0 1em"><h1>WhatsApp MCP is starting</h1><p>The app is starting, or waiting for a connection to WhatsApp. This page reloads itself every 10 seconds.</p></body></html>';
        }

        # Ingress strips its prefix and sends it in a header; see $ingress_prefix above.
        location /pair {
            error_page 502 503 504 = @starting;
            proxy_pass http://127.0.0.1:8765;
            proxy_http_version 1.1;
            # The upstream Host check accepts only loopback with port 8765.
            proxy_set_header Host 127.0.0.1:8765;
            # With -allow-remote, /pair* needs the bearer token like /mcp.
            proxy_set_header Authorization "Bearer __MCP_TOKEN__";
            # The upstream Origin check rejects the browser's Origin on POST forms.
            proxy_set_header Origin "";
            # Uncompressed body, so sub_filter can rewrite it.
            proxy_set_header Accept-Encoding "";
            proxy_set_header Connection "";
            # Go sends "Location: /pair"; add the Ingress prefix.
            # Prefix form, not a regex: the prefix map's own regex would clobber $1.
            proxy_redirect / $ingress_prefix/;
            # The HTML uses absolute URLs (src, action, href, meta refresh).
            # Only text/html is filtered; the QR PNG passes through untouched.
            sub_filter_once off;
            sub_filter '="/pair' '="$ingress_prefix/pair';
            sub_filter 'url=/pair' 'url=$ingress_prefix/pair';
        }

        location / { return 404; }
    }
}
