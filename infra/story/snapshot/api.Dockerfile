# For filling the demo's snapshot only (scripts/demo/snapshot.py). Never a product image.
FROM pm-story-api
USER root
RUN apt-get update -qq && apt-get install -y -qq libfaketime >/dev/null
USER 1000
