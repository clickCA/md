// @ts-check
const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * JGit (the Android git engine) still carries optional code paths for desktop
 * JVMs: process handles, JMX management beans, GSS Kerberos and SLF4J
 * bindings. None of them exist on Android and none are reached by the git
 * operations md uses, but R8 full mode fails a release build on the missing
 * classes. Add the `-dontwarn` rules AGP generates for them to the app's
 * ProGuard file on every prebuild, so release builds stay reproducible.
 */
const MARKER = '# md: JGit optional desktop-JVM integrations (AGP missing_rules.txt)';
const RULES = [
  '-dontwarn java.lang.ProcessHandle',
  '-dontwarn java.lang.management.ManagementFactory',
  '-dontwarn javax.management.InstanceAlreadyExistsException',
  '-dontwarn javax.management.InstanceNotFoundException',
  '-dontwarn javax.management.JMException',
  '-dontwarn javax.management.MBeanRegistrationException',
  '-dontwarn javax.management.MBeanServer',
  '-dontwarn javax.management.MalformedObjectNameException',
  '-dontwarn javax.management.NotCompliantMBeanException',
  '-dontwarn javax.management.ObjectInstance',
  '-dontwarn javax.management.ObjectName',
  '-dontwarn org.ietf.jgss.GSSContext',
  '-dontwarn org.ietf.jgss.GSSCredential',
  '-dontwarn org.ietf.jgss.GSSException',
  '-dontwarn org.ietf.jgss.GSSManager',
  '-dontwarn org.ietf.jgss.GSSName',
  '-dontwarn org.ietf.jgss.Oid',
  '-dontwarn org.slf4j.impl.StaticLoggerBinder',
].join('\n');

const withAndroidProguard = (config) =>
  withDangerousMod(config, [
    'android',
    (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      if (!current.includes(MARKER)) {
        const separator = current === '' || current.endsWith('\n') ? '' : '\n';
        fs.writeFileSync(file, `${current}${separator}\n${MARKER}\n${RULES}\n`);
      }
      return cfg;
    },
  ]);

module.exports = withAndroidProguard;
