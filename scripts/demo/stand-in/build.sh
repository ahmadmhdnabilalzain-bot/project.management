#!/bin/bash
# The five images, as render.yaml builds them; the base image with this container's proxy CA.
cd /home/user/project.management
S=/tmp/claude-0/s/364341148802/scratchpad
NODE=$(grep -m1 '^FROM' apps/web/Dockerfile | awk '{print $2}')
b(){ n=$1; f=$2; shift 2; docker build --network host --build-context "$NODE=docker-image://pm-node-ca" --build-arg HTTPS_PROXY=$HTTPS_PROXY --build-arg https_proxy=$HTTPS_PROXY "$@" -f $f -t $n . > $S/r/build-$n.log 2>&1; echo "$n $?"; }
b pm-r-api apps/api/Dockerfile
b pm-r-web apps/web/Dockerfile --build-arg VITE_API_BASE_PATH=/api --build-arg VITE_DEPLOYMENT_PROFILE=demo --build-arg EDGE_GATE=demo
b pm-r-keycloak infra/render/keycloak/Dockerfile
b pm-r-auth infra/render/auth-edge/Dockerfile
