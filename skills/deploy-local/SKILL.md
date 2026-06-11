---
name: deploy-local
description: >
  Build and deploy the app to the local environment.
  Runs deploy-local.sh, checks pm2 status, and reports result.
  Triggered by /deploy_local or queue<local_deploy>.
user-invocable: true
---

# Deploy Local Skill

When triggered, run the local_deploy workflow:

1. Read the template: `/home/admin/.openclaw/workspace/prompts/local_deploy.md`
2. Execute the steps described in that template

Script location: `/home/admin/.openclaw/workspace/scripts/deploy-local.sh`

If the script doesn't exist yet, tell the user it needs to be created
and ask them what the build command is (npm run build, next build, etc.)
