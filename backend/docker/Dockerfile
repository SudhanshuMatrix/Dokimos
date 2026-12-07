FROM php:8.3-apache-bookworm

# Moodle 4.5 LTS source inspected for the Dokimos integration. Change this deliberately after testing upgrades.
ARG MOODLE_REF=9bf85a81cca25af2547355ad8950c40118567833
RUN apt-get update && apt-get install -y --no-install-recommends \
      git ca-certificates curl libpq-dev libicu-dev libzip-dev libpng-dev libjpeg62-turbo-dev \
      libfreetype6-dev libxml2-dev libonig-dev \
    && docker-php-ext-configure gd --with-freetype --with-jpeg \
    && docker-php-ext-install -j"$(nproc)" pgsql pdo_pgsql intl zip gd soap exif opcache mbstring \
    && a2enmod rewrite headers remoteip \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /var/www/html
# The Apache base owns its document root as www-data; Git runs as root during build.
RUN chown root:root /var/www/html \
    && git init . && git remote add origin https://github.com/moodle/moodle.git \
    && git fetch --depth=1 origin "$MOODLE_REF" && git checkout --detach FETCH_HEAD \
    && rm -rf .git
COPY backend/moodle/local/dokimos /var/www/html/local/dokimos
COPY backend/moodle/mod/quiz/accessrule/dokimos /var/www/html/mod/quiz/accessrule/dokimos
COPY backend/docker/config.php /var/www/html/config.php
COPY backend/docker/php.ini /usr/local/etc/php/conf.d/dokimos.ini
COPY backend/docker/apache.conf /etc/apache2/sites-available/000-default.conf
COPY backend/docker/entrypoint.sh backend/docker/setup.sh backend/docker/install.php backend/docker/configure.php backend/docker/health.php /opt/dokimos/
RUN chmod 0755 /opt/dokimos/entrypoint.sh && mkdir -p /var/www/moodledata \
    && chown www-data:www-data /var/www/moodledata
VOLUME /var/www/moodledata
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
    CMD su -s /bin/sh www-data -c 'php /opt/dokimos/health.php'
ENTRYPOINT ["/opt/dokimos/entrypoint.sh"]
CMD ["apache2-foreground"]
