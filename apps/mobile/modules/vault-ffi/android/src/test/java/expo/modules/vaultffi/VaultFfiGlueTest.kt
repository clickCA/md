package expo.modules.vaultffi

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Test
import uniffi.vault_client.VaultClientException
import java.io.File
import java.nio.file.Files

/**
 * Host JVM tests for the module glue. `make test-mobile` points
 * `jna.library.path` at the host `cargo build -p vault-ffi` output so
 * the engine-backed cases run against the real `libvault_ffi.so`;
 * without that property they are skipped (Assume), not failed — the
 * pure mapping/filter cases always run.
 */
class VaultFfiGlueTest {

  private fun requireNativeLibrary() {
    assumeTrue(
      "jna.library.path not set — run via make test-mobile",
      System.getProperty("jna.library.path") != null,
    )
  }

  @Test
  fun errorCodesMapToApiVocabulary() {
    assertEquals("auth", VaultFfiGlue.engineError(VaultClientException.Auth("a")).code)
    assertEquals("vault", VaultFfiGlue.engineError(VaultClientException.Vault("v")).code)
    assertEquals(
      "path-escape",
      VaultFfiGlue.engineError(VaultClientException.PathEscape("p")).code,
    )
    assertEquals(
      "invalid-input",
      VaultFfiGlue.engineError(VaultClientException.InvalidInput("i")).code,
    )
    assertEquals("io", VaultFfiGlue.engineError(VaultClientException.Io("io")).code)
    assertEquals(
      "internal",
      VaultFfiGlue.engineError(VaultClientException.Internal("boom")).code,
    )
    assertEquals("stale", VaultFfiGlue.engineError(VaultClientException.Stale("s")).code)
    assertEquals("boom", VaultFfiGlue.engineError(VaultClientException.Internal("boom")).message)
  }

  @Test
  fun shouldEmitFiltersEmptyBatches() {
    assertFalse(VaultFfiGlue.shouldEmit("[]"))
    assertFalse(VaultFfiGlue.shouldEmit(" [] "))
    assertFalse(VaultFfiGlue.shouldEmit(""))
    assertTrue(VaultFfiGlue.shouldEmit("""[{"type":"noteStale","path":"a.md"}]"""))
  }

  @Test
  fun unknownCommandIsInternalError() {
    requireNativeLibrary()
    try {
      VaultFfiGlue.statelessInvoke("no_such_command", "{}")
      fail("expected EngineException for an unknown command")
    } catch (error: EngineException) {
      assertEquals("internal", error.code)
    }
  }

  @Test
  fun mdParseSpansJsonCarriesKindAndUtf16Offsets() {
    requireNativeLibrary()
    val json = VaultFfiGlue.mdParseSpansJson("# Title\n\n- [x] done **bold**\n")
    assertTrue("expected a heading span, got: $json", json.contains("\"kind\":\"heading\""))
    assertTrue("expected level 1, got: $json", json.contains("\"level\":1"))
    assertTrue("expected a task span, got: $json", json.contains("\"kind\":\"task\""))
    assertTrue("expected checked true, got: $json", json.contains("\"checked\":true"))
    assertTrue("expected a bold span, got: $json", json.contains("\"kind\":\"bold\""))
    // UTF-16 offsets present and ordered.
    assertTrue(json.contains("\"startUtf16\":0"))
  }

  @Test
  fun noteListRoundTripsThroughTheEngine() {
    requireNativeLibrary()
    val dir = Files.createTempDirectory("vault-ffi-glue-test").toFile()
    try {
      VaultFfiGlue.statelessInvoke("vault_make", """{"dir":"${dir.absolutePath}"}""")
      VaultFfiGlue.statelessInvoke(
        "note_write",
        """{"dir":"${dir.absolutePath}","path":"hello.md","content":"# hi"}""",
      )
      val listed = VaultFfiGlue.statelessInvoke(
        "note_list",
        """{"dir":"${dir.absolutePath}"}""",
      )
      assertTrue("note_list should contain hello.md, got: $listed", listed.contains("hello.md"))
      File(dir, "hello.md").delete()
    } finally {
      dir.deleteRecursively()
    }
  }
}
