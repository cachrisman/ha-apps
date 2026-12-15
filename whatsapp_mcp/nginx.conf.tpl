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
}
