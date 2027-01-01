FROM oven/bun:1-distroless
WORKDIR /app
COPY .data/server.js .
CMD ["server.js"]
