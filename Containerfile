FROM node:26-slim AS base
ENV PNPM_HOME="/pnpm"
ENV NODE_ENV="production"
ENV PATH="$PNPM_HOME:$PATH"

RUN npm i -g pnpm@12.15 \
  && apt update && apt install -y build-essential python3 git \
  && mkdir -p /app /app/shared /app/server /app/scripts /app/client /app/pyright/packages/pyright-internal app/codemirror-lsp-client

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.loose.json tsconfig.base.json /app/
COPY patches /app/patches/
COPY scripts/package.json scripts/tsconfig.json scripts/build-pocketpy.ts /app/scripts/

FROM base AS pocketpy-builder

RUN git clone --depth=1 --branch=7.0.3 https://github.com/emscripten-core/emsdk.git /emsdk
WORKDIR /emsdk
RUN ./emsdk install 7.0.3
RUN ./emsdk activate 7.0.3

COPY pocketpy /app/pocketpy

RUN --mount=type=cache,id=pnpm,target=/pnpm/store cd /emsdk && . ./emsdk_env.sh && cd /app && pnpm install --filter=scripts --frozen-lockfile

FROM base AS client-builder

ARG ROOT_URL
ARG GA_MEASUREMENT_ID

WORKDIR /app

COPY --from=pocketpy-builder /app/shared/*.wasm /app/shared/*.js /app/shared/

COPY pyright/packages/pyright-internal /app/pyright/packages/pyright-internal
COPY codemirror-lsp-client ./codemirror-lsp-client
COPY client ./client
COPY shared ./shared

RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install \
  --filter=client --filter=scripts --filter=@codemirror/lsp-client \
  --filter=pyright-internal --frozen-lockfile
RUN pnpm run --filter=client build -m production

FROM base AS server-builder

WORKDIR /app

COPY server /app/server
RUN --mount=type=cache,id=pnpm,target=/pnpm/store SKIP_BUILD_POCKETPY=1 pnpm install --filter=scripts --filter=server --frozen-lockfile

COPY --from=pocketpy-builder /app/shared/*.wasm /app/shared/*.js /app/shared/
RUN pnpm deploy --prod --filter=server server-dist

FROM node:26-slim AS server
RUN mkdir /app
RUN apt update && apt install -y curl

WORKDIR /app

COPY --from=base /app /app
COPY --from=client-builder /app/client/dist /app/client/dist
COPY --from=server-builder /app/server-dist /app/server
RUN mv /app/server/node_modules /app/

COPY shared /app/shared
COPY --from=pocketpy-builder /app/shared/*.wasm /app/shared/*.js /app/shared/

WORKDIR /app/server

CMD node --import tsx/esm ./src/main.ts
