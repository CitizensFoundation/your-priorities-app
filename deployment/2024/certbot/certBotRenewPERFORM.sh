COMPOSE="/usr/local/bin/docker-compose"

$COMPOSE run certbot renew && $COMPOSE up -d --no-deps --force-recreate webserver
