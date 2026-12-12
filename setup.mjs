import { launch, envFile, secret, url } from './setup/runner.mjs'

launch({
  id: 'sastra',
  clear: { INITIAL_ADMIN_EMAIL: '', INITIAL_ADMIN_TOKEN: '', ENABLE_INITIAL_ADMIN_BOOTSTRAP: 'false' },
  files: ['deploy/compose/.env'],
  ports: { web: 3243, mail: 18026 },
  options: ['email'],
  compose: ['-f', 'deploy/compose/docker-compose.yml', '-f', 'setup/mail.yaml'],
  configure({ web, mail }, { email = 'admin@localhost.test' }) {
    envFile(
      'deploy/compose/.env',
      {
        SASTRA_PORT: '127.0.0.1:' + web,
        POSTGRES_PASSWORD: secret(),
        BETTER_AUTH_URL: url(web),
        BETTER_AUTH_SECRET: secret(),
        AUTH_PROVISIONING_SECRET: secret(),
        CRON_SECRET: secret(),
        APP_ENCRYPTION_KEY: secret(),
        INITIAL_ADMIN_EMAIL: email,
        INITIAL_ADMIN_TOKEN: secret(),
        ENABLE_INITIAL_ADMIN_BOOTSTRAP: 'true',
        SMTP_HOST: 'mailpit',
        SMTP_PORT: 1025,
        LOCAL_MAIL_PORT: mail,
      },
      'deploy/compose/.env.example',
    )
  },
  checks: ({ web, mail }) => [
    ['Health', web, '/api/health'],
    ['Planner', web, '/login'],
    ['Local mail', mail, '/'],
  ],
  next: 'Use Create the first admin with INITIAL_ADMIN_EMAIL and INITIAL_ADMIN_TOKEN in deploy/compose/.env. Email stays in Mailpit. Attachments need separate storage.',
})
