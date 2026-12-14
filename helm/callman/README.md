# callman

Helm chart for the Callman on-prem platform: backend API, scenario worker,
migrations Job, admin panel, optional UI-test runner, optional bundled
MongoDB/Redis. One chart for vanilla Kubernetes (Ingress) and OpenShift
(Route, restricted-v2 SCC).

```bash
helm install callman oci://registry.meiksense.com/callman/charts/callman \
  -n callman --create-namespace -f my-values.yaml
```

Full guide, secret setup, the `.env` → values mapping table, airgap
procedure: [`docs/HELM-INSTALL.md`](../../docs/HELM-INSTALL.md).

The chart, the backend family, the UI runner and the admin panel share one
version: chart 1.1.0 is on-prem 1.1.0, and its images and the chart come from
`registry.meiksense.com`. Coming from on-prem 1.0.x (charts 0.2.0–0.7.0)? That
is a new installation, not a `helm upgrade` — see
[`docs/HELM-INSTALL.md`](../../docs/HELM-INSTALL.md#coming-from-on-prem-10x).
