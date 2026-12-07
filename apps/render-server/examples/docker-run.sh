docker run -d --name livery-render --restart unless-stopped \
  -p 8788:8788 \
  -e LIVERY_SDK_KEY \
  -v livery-render-cache:/var/cache/livery \
  ghcr.io/andrewkuktenko/livery-render-server:latest
