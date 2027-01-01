# The whole game: rooms, page and optional backup. Runs on anything that runs
# containers:  docker run -p 8080:8080 -v games:/data griddy-guessy
FROM oven/bun:1-distroless
COPY --from=litestream/litestream:0.5.22 /usr/local/bin/litestream /usr/local/bin/litestream
WORKDIR /app
COPY .data/server.js .
COPY dist dist
ENV PORT=8080 DATA_DIR=/data WEB_DIR=dist
EXPOSE 8080
CMD ["server.js"]
