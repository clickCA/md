// @ts-check
const { withDangerousMod, withGradleProperties } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Release builds must not run R8: JGit loads parts of itself reflectively and
 * the shrunk/obfuscated jar throws NoSuchMethodException at runtime
 * (getRepoState is the first call to fail). Keep minification off through
 * gradle.properties so every prebuild stays reproducible.
 *
 * The template still sets android.enableMinifyInReleaseBuilds=true, so the
 * generated ProGuard file gets the `-dontwarn` rules AGP reports for JGit's
 * optional desktop-JVM integrations (process handles, JMX, GSS, SLF4J) in
 * case shrinking is ever turned back on with keep rules for JGit.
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

const withReleaseMinifyOff = (config) =>
  withGradleProperties(config, (cfg) => {
    const key = 'android.enableMinifyInReleaseBuilds';
    const existing = cfg.modResults.find(
      (item) => item.type === 'property' && item.key === key
    );
    if (existing) {
      existing.value = 'false';
    } else {
      cfg.modResults.push({ type: 'property', key, value: 'false' });
    }
    return cfg;
  });

const withAndroidProguard = (config) =>
  withReleaseMinifyOff(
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
    ])
  );

module.exports = withAndroidProguard;
