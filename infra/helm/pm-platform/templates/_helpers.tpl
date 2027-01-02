{{/* Chart name. */}}
{{- define "pm.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 40 | trimSuffix "-" -}}
{{- end -}}

{{/* Release-scoped base name. Component names append a suffix, so keep this short. */}}
{{- define "pm.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 40 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 40 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 40 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/* Labels on every object. */}}
{{- define "pm.labels" -}}
helm.sh/chart: {{ printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" }}
app.kubernetes.io/name: {{ include "pm.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/part-of: pm-platform
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{/* Selector labels. Call with a dict: root (the chart context) and component. */}}
{{- define "pm.selectorLabels" -}}
app.kubernetes.io/name: {{ include "pm.name" .root }}
app.kubernetes.io/instance: {{ .root.Release.Name }}
app.kubernetes.io/component: {{ .component }}
{{- end -}}

{{/* Service account names. Workloads share one; the migration hook has its own because
the shared one does not exist yet when a pre-install hook runs. */}}
{{- define "pm.serviceAccountName" -}}
{{- include "pm.fullname" . -}}
{{- end -}}

{{- define "pm.migrationServiceAccountName" -}}
{{- printf "%s-migrate" (include "pm.fullname" .) -}}
{{- end -}}

{{/* Image reference. Call with a dict: root and image. A digest wins over a tag. */}}
{{- define "pm.image" -}}
{{- if .image.digest -}}
{{- printf "%s@%s" .image.repository .image.digest -}}
{{- else -}}
{{- printf "%s:%s" .image.repository (default .root.Chart.AppVersion .image.tag) -}}
{{- end -}}
{{- end -}}

{{/* Pod security context: OpenShift restricted-v2. No runAsUser, runAsGroup or fsGroup:
the platform assigns a UID from the namespace range (GID 0). */}}
{{- define "pm.podSecurityContext" -}}
runAsNonRoot: true
seccompProfile:
  type: RuntimeDefault
{{- end -}}

{{/* Container security context: restricted-v2. */}}
{{- define "pm.containerSecurityContext" -}}
allowPrivilegeEscalation: false
privileged: false
readOnlyRootFilesystem: true
runAsNonRoot: true
capabilities:
  drop:
    - ALL
seccompProfile:
  type: RuntimeDefault
{{- end -}}

{{/* topologySpreadConstraints with this component's labelSelector added.
Call with a dict: root, component, constraints. */}}
{{- define "pm.topologySpread" -}}
{{- $root := .root -}}
{{- $component := .component -}}
{{- range .constraints }}
- {{ toYaml . | nindent 2 | trim }}
  labelSelector:
    matchLabels:
      {{- include "pm.selectorLabels" (dict "root" $root "component" $component) | nindent 6 }}
{{- end }}
{{- end -}}

{{/* Guard: Ingress and Route are alternatives. */}}
{{- define "pm.validate" -}}
{{- if and .Values.ingress.enabled .Values.route.enabled -}}
{{- fail "ingress.enabled and route.enabled are alternatives: enable only one" -}}
{{- end -}}
{{- end -}}

{{/* TCP port of a URL: the explicit one, else 80 for http and 443 otherwise. */}}
{{- define "pm.urlPort" -}}
{{- $u := urlParse . -}}
{{- $explicit := regexFind ":[0-9]+$" $u.host -}}
{{- if $explicit -}}
{{- trimPrefix ":" $explicit -}}
{{- else if eq $u.scheme "http" -}}
80
{{- else -}}
443
{{- end -}}
{{- end -}}

{{/* The object store's port: the endpoint's, or 443 for the provider's own endpoint. */}}
{{- define "pm.storagePort" -}}
{{- if .Values.objectStorage.endpoint -}}
{{- include "pm.urlPort" .Values.objectStorage.endpoint -}}
{{- else -}}
443
{{- end -}}
{{- end -}}

{{/* Destination ports of the API's external egress (unique), as NetworkPolicy port entries. */}}
{{- define "pm.apiEgressPorts" -}}
{{- $ports := list (toString .Values.database.port) (toString .Values.valkey.port) (toString .Values.smtp.port) (include "pm.urlPort" .Values.oidc.issuerUrl) -}}
{{- $ports = append $ports (include "pm.storagePort" .) -}}
{{- if not .Values.keyStore.deploy.enabled -}}
{{- $ports = append $ports (include "pm.urlPort" (include "pm.keyStoreUrl" .)) -}}
{{- end -}}
{{- range ($ports | uniq | sortAlpha) }}
- port: {{ . }}
  protocol: TCP
{{- end }}
{{- end -}}

{{/* The identity server the worker calls to reset a factor: set, or the issuer without its realm. */}}
{{- define "pm.identityAdminUrl" -}}
{{- .Values.identityAdmin.url | default (regexReplaceAll "/realms/[^/]+/?$" .Values.oidc.issuerUrl "") -}}
{{- end -}}

{{/* External CIDR peers for egress rules; fails unless explicit. */}}
{{- define "pm.externalCidrs" -}}
{{- if .Values.networkPolicy.egress.allowAnyExternalEgress -}}
- ipBlock:
    cidr: 0.0.0.0/0
{{- else if .Values.networkPolicy.egress.externalCidrs -}}
{{- range .Values.networkPolicy.egress.externalCidrs }}
- ipBlock:
    cidr: {{ . | quote }}
{{- end }}
{{- else -}}
{{- fail "networkPolicy.egress.externalCidrs is empty: list the CIDRs of PostgreSQL, Valkey, S3, the OIDC issuer and SMTP, or set networkPolicy.egress.allowAnyExternalEgress=true (any address, listed ports only), or set networkPolicy.enabled=false" -}}
{{- end -}}
{{- end -}}

{{/* The key store's address: the own component's Service, else the client's store. */}}
{{- define "pm.keyStoreUrl" -}}
{{- if .Values.keyStore.deploy.enabled -}}
{{- printf "https://%s-key-store:8200" (include "pm.fullname" .) -}}
{{- else -}}
{{- required "keyStore.url is required unless keyStore.deploy.enabled" .Values.keyStore.url -}}
{{- end -}}
{{- end -}}

{{/* A file of infra/key-store. A packaging that lost the link must not install an empty store. */}}
{{- define "pm.keyStoreFile" -}}
{{- $path := printf "files/key-store/%s" .name -}}
{{- required (printf "%s is missing or empty in this chart" $path) (.root.Files.Get $path) -}}
{{- end -}}

{{/* What the API and the worker are told about the virus scanner; production takes no other. */}}
{{- define "pm.scannerEnv" }}
- name: ATTACHMENT_SCANNER
  value: clamav
- name: CLAMAV_HOST
  value: {{ include "pm.fullname" . }}-virus-scanner
{{- end -}}

{{/* The sealing key of contacts' addresses, for the API and the worker, while mail is on. */}}
{{- define "pm.contactSealingEnv" -}}
{{- with .Values.documentMail }}
{{- if and .enabled .sealingKey.secretRef.name }}
- name: MAIL_ADDRESS_SEALING_KEY_ID
  value: {{ .sealingKey.id | quote }}
- name: MAIL_ADDRESS_SEALING_KEY
  valueFrom:
    secretKeyRef:
      name: {{ .sealingKey.secretRef.name }}
      key: {{ .sealingKey.secretRef.key }}
{{- if .sealingKey.earlierKeysKey }}
- name: MAIL_ADDRESS_EARLIER_KEYS
  valueFrom:
    secretKeyRef:
      name: {{ .sealingKey.secretRef.name }}
      key: {{ .sealingKey.earlierKeysKey }}
{{- end }}
{{- end }}
{{- end }}
{{- end -}}

{{/*
The mail server, for the worker only. A half-filled set is rendered as it is: the worker's
readiness names the variable.
*/}}
{{- define "pm.mailServerEnv" -}}
{{- if .Values.documentMail.enabled }}
{{- with .Values.smtp }}
- name: MAIL_SMTP_HOST
  value: {{ .host | quote }}
- name: MAIL_SMTP_PORT
  value: {{ .port | quote }}
- name: MAIL_SMTP_SECURE
  value: {{ .secure | quote }}
- name: MAIL_FROM
  value: {{ .from | quote }}
{{- if .authSecretRef.name }}
- name: MAIL_SMTP_USERNAME
  valueFrom:
    secretKeyRef:
      name: {{ .authSecretRef.name }}
      key: {{ .authSecretRef.usernameKey }}
- name: MAIL_SMTP_PASSWORD
  valueFrom:
    secretKeyRef:
      name: {{ .authSecretRef.name }}
      key: {{ .authSecretRef.passwordKey }}
{{- end }}
{{- end }}
{{- end }}
{{- end -}}

{{/* The opt-outs from verified TLS, rendered only when switched on. */}}
{{- define "pm.databaseTransportEnv" -}}
{{- if (.Values.database).allowPlaintext }}
- name: DATABASE_ALLOW_PLAINTEXT
  value: "true"
{{- end }}
{{- end -}}

{{- define "pm.objectStorageTransportEnv" -}}
{{- if (.Values.objectStorage).allowPlaintext }}
- name: S3_ALLOW_PLAINTEXT
  value: "true"
{{- end }}
{{- end -}}

{{- define "pm.valkeyTransportEnv" -}}
{{- if (.Values.valkey).allowPlaintext }}
- name: VALKEY_ALLOW_PLAINTEXT
  value: "true"
{{- end }}
{{- end -}}

{{- define "pm.sessionValkeyTransportEnv" -}}
{{- if (.Values.session).valkeyAllowPlaintext }}
- name: SESSION_VALKEY_ALLOW_PLAINTEXT
  value: "true"
{{- end }}
{{- end -}}
