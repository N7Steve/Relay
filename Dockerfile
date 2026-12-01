# syntax = docker/dockerfile:1

# Make sure RUBY_VERSION matches the Ruby version in .ruby-version and Gemfile
ARG RUBY_VERSION=3.4.9
FROM registry.docker.com/library/ruby:$RUBY_VERSION-slim AS base

# Rails app lives here
WORKDIR /rails

# Install base packages
RUN apt-get update -qq \
    && apt-get install --no-install-recommends -y curl libvips postgresql-client libyaml-0-2 procps libjemalloc2 \
    && rm -rf /var/lib/apt/lists /var/cache/apt/archives

# Set production environment
ARG BUILD_COMMIT_SHA
ENV RAILS_ENV="production" \
    BUNDLE_DEPLOYMENT="1" \
    BUNDLE_PATH="/usr/local/bundle" \
    BUNDLE_WITHOUT="development:test" \
    BUILD_COMMIT_SHA=${BUILD_COMMIT_SHA}

# Throw-away build stage to reduce size of final image
FROM base AS build

# Install packages needed to build gems
RUN apt-get update -qq \
    && apt-get install --no-install-recommends -y build-essential libpq-dev git pkg-config libyaml-dev \
    && rm -rf /var/lib/apt/lists /var/cache/apt/archives

# Install application gems
COPY .ruby-version Gemfile Gemfile.lock ./
RUN bundle install \
    && rm -rf ~/.bundle/ "${BUNDLE_PATH}"/ruby/*/cache "${BUNDLE_PATH}"/ruby/*/bundler/gems/*/.git \
    && bundle exec bootsnap precompile --gemfile -j 0

# Copy application code
COPY . .

# Normalize executable scripts copied from a Windows checkout.
RUN find bin -type f -exec sed -i 's/\r$//' {} + && chmod +x bin/*

# Precompile bootsnap code for faster boot times
RUN bundle exec bootsnap precompile -j 0 app/ lib/

# Precompiling assets for production without requiring secret RAILS_MASTER_KEY
RUN SECRET_KEY_BASE_DUMMY=1 ./bin/rails assets:precompile

# Relay web (web/, Angular), the official interface. WebFrontend serves this
# build on the main port (RELAY_WEB_PORT, 3002); the deprecated classic
# interface answers on any other published port (3003 on TrueNAS).
FROM node:24.22.0-alpine3.24 AS web-build
WORKDIR /relay/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
WORKDIR /relay
COPY design/tokens design/tokens
COPY app/assets/fonts app/assets/fonts
COPY app/assets/tailwind/relay-design-system/theme-relay.css app/assets/tailwind/relay-design-system/
COPY public/relay-logo.png public/favicon.ico public/favicon-32x32.png public/apple-touch-icon.png public/
# web/tools/icons.mjs reads the category icon list (Category.icon_codes).
COPY app/models/category.rb app/models/
COPY web web
RUN cd web && npm run build

# Optional signed Android build served by /api/v1/android/updates. The local
# release replaces this empty stage with
# --build-context android-release=<folder containing relay-android/>.
FROM base AS android-release
RUN mkdir -p /relay-android

# Final stage for app image
FROM base

# Run and own only the runtime files as a non-root user for security
RUN groupadd --system --gid 1000 rails && \
    useradd rails --uid 1000 --gid 1000 --create-home --shell /bin/bash
USER 1000:1000

# Copy built artifacts: gems, application
COPY --chown=rails:rails --from=build "${BUNDLE_PATH}" "${BUNDLE_PATH}"
COPY --chown=rails:rails --from=build /rails /rails
COPY --chown=rails:rails --from=android-release /relay-android/ /rails/android-release/
COPY --chown=rails:rails --from=web-build /relay/web/dist/browser/ /rails/web/dist/browser/

# Entrypoint prepares the database.
ENTRYPOINT ["/rails/bin/docker-entrypoint"]

# Start the server by default, this can be overwritten at runtime
EXPOSE 3000
CMD ["./bin/rails", "server"]
