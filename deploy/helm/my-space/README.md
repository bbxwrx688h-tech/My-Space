# My-Space Helm chart

This chart deploys the app, Service, ConfigMap and one TLS-terminated OpenShift Route. PostgreSQL is managed separately. The application automatically runs SQL migrations on startup; the PostgreSQL account must have permission to run them.

Build the image with the project Dockerfile and push it to a registry accessible to the cluster. Create an existing Secret in the target project using your organization's secret-management process, with the keys `DATABASE_URL`, `ADMIN_PASSWORD`, and `CONFIRMATION_SECRET` (at least 32 random characters). Optionally add `CALENDAR_MAIL_API_KEY`. Do not commit credential values. `DATABASE_URL` must use your existing PostgreSQL Service DNS name and database credentials, and the database must already exist.

Install using Helm with the correct project and image:

```sh
oc project <project>
helm upgrade --install my-space ./deploy/helm/my-space \
  --namespace <project> \
  --set image.repository=<registry>/<image> \
  --set image.tag=<image-tag> \
  --set existingSecret=<secret-name>
oc get route -n <project>
oc rollout status deployment/my-space-my-space -n <project>
```

Leave `route.host` empty to let OpenShift choose a hostname, or set it to an approved internal hostname. Configure your router's certificate and internal DNS as appropriate. The Route terminates TLS at the router and redirects HTTP to HTTPS. Use `imagePullSecrets` if required for your registry. Changing Secret values does not automatically restart existing Pods; roll out a restart after updating them.

The database URL, confirmation secret and admin password must be consistent across replicas. The initial local admin password is applied only when creating the first local admin; updating the Secret later does not change that existing password. Calendar mail remains preview-only and AD FS is not yet implemented, so production employee login is unavailable. Readiness and liveness probes test whether the app's TCP port accepts connections; they do not verify PostgreSQL health after startup.
