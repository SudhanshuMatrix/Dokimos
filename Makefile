# SPDX-License-Identifier: Apache-2.0
.DEFAULT_GOAL := help
SHELL := /bin/sh

DOCKER ?= docker
COMPOSE ?= $(DOCKER) compose
ENV_FILE ?= .env
WAIT_TIMEOUT ?= 180
SOURCE_REVISION ?= $(shell git rev-parse HEAD 2>/dev/null || printf unknown)
STACK = $(COMPOSE) --env-file "$(ENV_FILE)" --profile browser

.PHONY: help init check build setup upgrade up run stop down restart logs status health urls credentials test

help:
	@printf '%s\n' \
	  'make run          Create local settings, build, install and start the full stack' \
	  'make init         Create private .env settings once; preserve an existing file' \
	  'make build        Build the Moodle and browser images' \
	  'make setup        Install Moodle once; preserve an existing installation' \
	  'make upgrade      Migrate an existing database after building updated images' \
	  'make up           Start the installed stack without rebuilding' \
	  'make stop         Stop containers and keep all data' \
	  'make down         Remove containers and keep database/upload volumes' \
	  'make restart      Restart the installed stack' \
	  'make logs         Follow container logs (Ctrl-C exits)' \
	  'make status       Show container state' \
	  'make health       Check Moodle and browser service health' \
	  'make urls         Show the running browser and Moodle addresses' \
	  'make credentials  Display the local bootstrap login values from .env' \
	  'make test         Run the Docker setup regression tests (requires Node)' \
	  '' \
	  'Requires Docker with Compose, make and openssl. Run commands from this directory.' \
	  'For standalone Compose: make COMPOSE=docker-compose run'

init:
	@sh scripts/dokimos/docker-env.sh "$(ENV_FILE)"
	@printf 'Local settings ready in %s.\n' "$(ENV_FILE)"

check:
	@test -f "$(ENV_FILE)" || { printf '%s\n' 'Missing settings. Run make init first.' >&2; exit 1; }
	@sh scripts/dokimos/docker-env.sh "$(ENV_FILE)"
	@$(COMPOSE) version >/dev/null 2>&1 || { printf '%s\n' 'Docker Compose is unavailable. Install Docker Desktop or the Compose plugin; alternatively use COMPOSE=docker-compose.' >&2; exit 1; }
	@$(DOCKER) info >/dev/null 2>&1 || { printf '%s\n' 'Docker is not running. Start Docker Desktop or your Docker engine, then retry.' >&2; exit 1; }

# Build sequentially to avoid competing for memory during the initial web build.
build: check
	$(STACK) build moodle
	DOKIMOS_SOURCE_REVISION="$(SOURCE_REVISION)" $(STACK) build app

setup: check
	$(STACK) up -d --wait --wait-timeout "$(WAIT_TIMEOUT)" db
	$(STACK) run --rm setup

# Back up before applying schema updates. Stop writers; preserve all persistent data.
upgrade: check
	$(STACK) stop cron web moodle app
	$(STACK) up -d --wait --wait-timeout "$(WAIT_TIMEOUT)" db
	$(STACK) run --rm setup upgrade

# Cron deliberately has no health check. Start it after Moodle becomes healthy.
up: check
	$(STACK) up -d --wait --wait-timeout "$(WAIT_TIMEOUT)" moodle web app
	$(STACK) up -d cron

# Separate recursive invocations preserve this order even with make -j.
run: init
	@$(MAKE) --no-print-directory build
	@$(MAKE) --no-print-directory setup
	@$(MAKE) --no-print-directory up
	@$(MAKE) --no-print-directory health
	@$(MAKE) --no-print-directory urls

stop: check
	$(STACK) stop

down: check
	$(STACK) down --remove-orphans

restart: check
	$(STACK) restart moodle web app cron

logs: check
	$(STACK) logs --follow --tail=100 moodle web app cron

status: check
	$(STACK) ps

health: check
	$(STACK) exec -T --user www-data moodle php /opt/dokimos/health.php
	$(STACK) exec -T web sh -c 'authority=$${DOKIMOS_WWWROOT#*://}; authority=$${authority%%/*}; wget -q -O - --header="Host: $$authority" http://127.0.0.1:8080/local/dokimos/health.php'
	$(STACK) exec -T app wget -q -O /dev/null http://127.0.0.1:8080/assets/env.json
	@printf '\n%s\n' 'Moodle and the browser app are healthy.'

urls: check
	@address="$$( $(STACK) port app 8080 )"; printf 'Browser app: http://%s\n' "$$address"
	@printf 'Moodle server: '; $(STACK) exec -T moodle printenv DOKIMOS_WWWROOT
	@printf '%s\n' 'Enter the Moodle server URL in the browser app. Use make credentials for the initial administrator login.'

credentials:
	@test -f "$(ENV_FILE)" || { printf '%s\n' 'Run make init first.' >&2; exit 1; }
	@awk '/^DOKIMOS_ADMIN_(USER|PASSWORD)=/ { print }' "$(ENV_FILE)"
	@printf '%s\n' 'If the bootstrap password was removed, use the existing administrator password.'

test:
	node --test scripts/dokimos/docker-env.test.mjs scripts/dokimos/docker-run.test.mjs backend/docker/setup.test.mjs scripts/dokimos/browser-proctoring.test.mjs scripts/dokimos/browser-storage.test.mjs
