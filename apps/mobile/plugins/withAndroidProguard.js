// @ts-check
const { withDangerousMod, withGradleProperties } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

/**
 * Android build tuning applied on every prebuild:
 *
 * - Release builds must not run R8: JGit loads parts of itself reflectively
 *   and the shrunk/obfuscated jar throws NoSuchMethodException at runtime
 *   (getRepoState is the first call to fail). Keep minification off through
 *   gradle.properties so every prebuild stays reproducible.
 * - D8 dexes in-process on AGP 9 / Gradle 9 and needs more than the
 *   template's 512m Metaspace (`D8: java.lang.OutOfMemoryError: Metaspace`),
 *   so raise the Gradle JVM's heap and Metaspace.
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

const GRADLE_PROPERTIES = {
  'android.enableMinifyInReleaseBuilds': 'false',
  'org.gradle.jvmargs': '-Xmx4g -XX:MaxMetaspaceSize=1g',
};

const withGradleTuning = (config) =>
  withGradleProperties(config, (cfg) => {
    for (const [key, value] of Object.entries(GRADLE_PROPERTIES)) {
      const existing = cfg.modResults.find(
        (item) => item.type === 'property' && item.key === key
      );
      if (existing) {
        existing.value = value;
      } else {
        cfg.modResults.push({ type: 'property', key, value });
      }
    }
    return cfg;
  });

const withAndroidProguard = (config) =>
  withGradleTuning(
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
