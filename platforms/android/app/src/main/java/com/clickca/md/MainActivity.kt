package com.clickca.md

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import com.clickca.md.theme.MdTokens
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.vault_client.VaultClientException
import uniffi.vault_client.VaultEvent
import uniffi.vault_client.VaultSession
import java.io.File

/**
 * Phase 3 slice of the native Android app (docs/NATIVE_PLAN.md): sandboxed
 * vault (filesDir/vaults/default) held by a UniFFI-generated `VaultSession`
 * (core/vault-client) — typed bindings, strict errors, pull-based events.
 * All engine calls run on Dispatchers.IO; the session owns threading,
 * auto-sync state, and external-change polling (REL-5/9).
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val vaultRoot = File(filesDir, "vaults/default").absolutePath
        setContent {
            // Same look as every platform: generated design tokens.
            MaterialTheme(
                colorScheme = darkColorScheme(
                    primary = MdTokens.PrimaryDark,
                    background = MdTokens.BackgroundDark,
                    surface = MdTokens.PanelDark,
                    onBackground = MdTokens.ForegroundDark,
                    onSurface = MdTokens.ForegroundDark,
                ),
            ) {
                Surface(modifier = Modifier.fillMaxSize()) {
                    VaultScreen(vaultRoot)
                }
            }
        }
    }
}

@Composable
private fun VaultScreen(vaultRoot: String) {
    val scope = rememberCoroutineScope()
    var session by remember { mutableStateOf<VaultSession?>(null) }
    var notes by remember { mutableStateOf<List<String>>(emptyList()) }
    var currentPath by remember { mutableStateOf<String?>(null) }
    var currentBase by remember { mutableStateOf<String?>(null) }
    var editorText by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("Opening vault…") }

    fun fail(e: VaultClientException) {
        status = "${e::class.simpleName}: ${e.message ?: "engine error"}"
    }

    fun refresh(s: VaultSession) {
        scope.launch {
            try {
                notes = withContext(Dispatchers.IO) { s.noteList() }
                status = if (notes.isEmpty()) "No notes yet" else "${notes.size} notes"
            } catch (e: VaultClientException) {
                fail(e)
            }
        }
    }

    LaunchedEffect(Unit) {
        try {
            val s = withContext(Dispatchers.IO) { VaultSession.create(vaultRoot, null) }
            session = s
            refresh(s)
            // Poll session events (external changes, sync results) on a timer.
            while (true) {
                delay(1000)
                val events = withContext(Dispatchers.IO) { s.pollEvents() }
                for (event in events) {
                    when (event) {
                        is VaultEvent.ExternalChanges -> {
                            status = "External changes: ${event.paths.joinToString()}"
                            refresh(s)
                        }
                        else -> Unit
                    }
                }
            }
        } catch (e: VaultClientException) {
            fail(e)
        }
    }

    Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
        Text("md", style = MaterialTheme.typography.headlineMedium)
        Text(status, style = MaterialTheme.typography.bodySmall)
        Row(modifier = Modifier.padding(vertical = 8.dp)) {
            Button(onClick = {
                val s = session ?: return@Button
                scope.launch {
                    try {
                        val name = "untitled-${System.currentTimeMillis()}.md"
                        withContext(Dispatchers.IO) { s.noteWrite(name, "# Untitled\n", null) }
                        refresh(s)
                    } catch (e: VaultClientException) {
                        fail(e)
                    }
                }
            }) { Text("New note") }
            Button(
                onClick = {
                    val s = session ?: return@Button
                    scope.launch {
                        try {
                            val dto = withContext(Dispatchers.IO) { s.sync(null) }
                            status = dto.action
                            refresh(s)
                        } catch (e: VaultClientException) {
                            fail(e)
                        }
                    }
                },
                modifier = Modifier.padding(start = 8.dp),
            ) { Text("Sync") }
            Button(
                onClick = {
                    val s = session ?: return@Button
                    val path = currentPath
                    if (path == null) {
                        status = "No note open"
                    } else {
                        scope.launch {
                            try {
                                withContext(Dispatchers.IO) {
                                    s.noteWrite(path, editorText, currentBase)
                                }
                                currentBase = editorText
                                status = "Saved $path"
                            } catch (e: VaultClientException) {
                                fail(e)
                            }
                        }
                    }
                },
                modifier = Modifier.padding(start = 8.dp),
            ) { Text("Save") }
        }

        if (currentPath != null) {
            Text(currentPath!!, style = MaterialTheme.typography.titleSmall)
            OutlinedTextField(
                value = editorText,
                onValueChange = { editorText = it },
                modifier = Modifier.fillMaxWidth().weight(1f),
            )
        } else {
            Text("Select a note", style = MaterialTheme.typography.titleSmall)
        }

        LazyColumn(modifier = Modifier.weight(1f)) {
            items(notes) { path ->
                Text(
                    path,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable {
                            val s = session ?: return@clickable
                            scope.launch {
                                try {
                                    val content = withContext(Dispatchers.IO) { s.noteRead(path) }
                                    currentPath = path
                                    currentBase = content
                                    editorText = content
                                    status = "Opened $path"
                                } catch (e: VaultClientException) {
                                    fail(e)
                                }
                            }
                        }
                        .padding(vertical = 10.dp),
                )
            }
        }
    }
}
