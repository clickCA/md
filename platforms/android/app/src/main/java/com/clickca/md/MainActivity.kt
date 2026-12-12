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
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Phase 3 vertical slice of the native Android app (docs/NATIVE_PLAN.md):
 * sandboxed vault (filesDir/vaults/default) → note list → editor with
 * guarded save (REL-7 `stale`) → sync. All engine calls cross into
 * libvault_ffi.so via [VaultFfi] on Dispatchers.IO — never the main thread.
 *
 * Scope note: single managed vault, no folder picker (scoped storage),
 * no clone/search/history yet — those land per the parity checklist.
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val vaultRoot = File(filesDir, "vaults/default").absolutePath
        setContent {
            MaterialTheme {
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
    var notes by remember { mutableStateOf<List<String>>(emptyList()) }
    var currentPath by remember { mutableStateOf<String?>(null) }
    var currentBase by remember { mutableStateOf<String?>(null) }
    var editorText by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("Opening vault…") }

    fun refresh() {
        scope.launch {
            try {
                val list = withContext(Dispatchers.IO) {
                    VaultFfi.vaultCreate(vaultRoot)
                    VaultFfi.noteList(vaultRoot)
                }
                notes = list
                status = if (list.isEmpty()) "No notes yet" else "${list.size} notes"
            } catch (e: VaultFfi.FfiException) {
                status = "${e.code}: ${e.message}"
            }
        }
    }

    LaunchedEffect(Unit) { refresh() }

    Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
        Text("md", style = MaterialTheme.typography.headlineMedium)
        Text(status, style = MaterialTheme.typography.bodySmall)
        Row(modifier = Modifier.padding(vertical = 8.dp)) {
            Button(onClick = {
                scope.launch {
                    try {
                        val name = "untitled-${System.currentTimeMillis()}.md"
                        withContext(Dispatchers.IO) {
                            VaultFfi.noteWrite(vaultRoot, name, "# Untitled\n", null)
                        }
                        refresh()
                    } catch (e: VaultFfi.FfiException) {
                        status = "${e.code}: ${e.message}"
                    }
                }
            }) { Text("New note") }
            Button(
                onClick = {
                    scope.launch {
                        try {
                            val action = withContext(Dispatchers.IO) { VaultFfi.vaultSync(vaultRoot) }
                            status = action
                            refresh()
                        } catch (e: VaultFfi.FfiException) {
                            status = "${e.code}: ${e.message}"
                        }
                    }
                },
                modifier = Modifier.padding(start = 8.dp),
            ) { Text("Sync") }
            Button(
                onClick = {
                    val path = currentPath
                    if (path == null) {
                        status = "No note open"
                    } else {
                        scope.launch {
                            try {
                                withContext(Dispatchers.IO) {
                                    VaultFfi.noteWrite(vaultRoot, path, editorText, currentBase)
                                }
                                currentBase = editorText
                                status = "Saved $path"
                            } catch (e: VaultFfi.FfiException) {
                                status = "${e.code}: ${e.message}"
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
                            scope.launch {
                                try {
                                    val content = withContext(Dispatchers.IO) {
                                        VaultFfi.noteRead(vaultRoot, path)
                                    }
                                    currentPath = path
                                    currentBase = content
                                    editorText = content
                                    status = "Opened $path"
                                } catch (e: VaultFfi.FfiException) {
                                    status = "${e.code}: ${e.message}"
                                }
                            }
                        }
                        .padding(vertical = 10.dp),
                )
            }
        }
    }
}
