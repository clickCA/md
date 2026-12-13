package com.clickca.md

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.clickca.md.theme.MdTokens
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.md_syntax.SpanKind
import uniffi.vault_client.VaultClientException
import uniffi.vault_client.VaultEvent
import uniffi.vault_client.VaultSession
import uniffi.vault_ffi.mdParseSpans
import java.io.File

/**
 * Native Android workspace (flagship polish): folder-grouped note tree,
 * guarded-save editor, rendered preview from shared `md-syntax` spans,
 * search, sync, and live session events — all over the UniFFI-generated
 * `VaultSession`, styled entirely from generated `MdTokens` so it looks
 * like every other platform's app (see docs/NATIVE_PLAN.md).
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val vaultRoot = File(filesDir, "vaults/default").absolutePath
        setContent {
            // Follow the system light/dark setting like every other platform
            // (web: prefers-color-scheme), styled from the same generated
            // MdTokens so colors match pixel-for-pixel.
            val dark = isSystemInDarkTheme()
            MaterialTheme(
                colorScheme = if (dark) {
                    darkColorScheme(
                        primary = MdTokens.PrimaryDark,
                        onPrimary = MdTokens.PrimaryForegroundDark,
                        secondary = MdTokens.SecondaryDark,
                        onSecondary = MdTokens.ForegroundDark,
                        background = MdTokens.BackgroundDark,
                        onBackground = MdTokens.ForegroundDark,
                        surface = MdTokens.PanelDark,
                        onSurface = MdTokens.ForegroundDark,
                        error = MdTokens.DestructiveDark,
                        onError = MdTokens.PrimaryForegroundLight,
                        outline = MdTokens.BorderDark,
                    )
                } else {
                    lightColorScheme(
                        primary = MdTokens.PrimaryLight,
                        onPrimary = MdTokens.PrimaryForegroundLight,
                        secondary = MdTokens.SecondaryLight,
                        onSecondary = MdTokens.ForegroundLight,
                        background = MdTokens.BackgroundLight,
                        onBackground = MdTokens.ForegroundLight,
                        surface = MdTokens.PanelLight,
                        onSurface = MdTokens.ForegroundLight,
                        error = MdTokens.DestructiveLight,
                        onError = MdTokens.PrimaryForegroundLight,
                        outline = MdTokens.BorderLight,
                    )
                },
            ) {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = if (dark) MdTokens.BackgroundDark else MdTokens.BackgroundLight,
                ) {
                    VaultScreen(vaultRoot, dark)
                }
            }
        }
    }
}

private fun styledPreview(text: String, dark: Boolean): AnnotatedString {
    val syntaxFunction = if (dark) MdTokens.SyntaxFunctionDark else MdTokens.SyntaxFunctionLight
    val fencedMuted = if (dark) MdTokens.MutedForegroundDark else MdTokens.MutedForegroundLight
    val heading = if (dark) MdTokens.HeadingDark else MdTokens.HeadingLight
    val added = if (dark) MdTokens.AddedDark else MdTokens.AddedLight
    val link = if (dark) MdTokens.PrimaryDark else MdTokens.PrimaryLight
    if (text.isEmpty()) return AnnotatedString("")
    val spans = try {
        mdParseSpans(text)
    } catch (e: Exception) {
        return AnnotatedString(text)
    }
    return buildAnnotatedString {
        append(text)
        for (span in spans) {
            val start = span.startUtf16.toInt().coerceIn(0, text.length)
            val end = span.endUtf16.toInt().coerceIn(start, text.length)
            if (end <= start) continue
            val style = when (val kind = span.kind) {
                is SpanKind.Bold -> SpanStyle(fontWeight = FontWeight.Bold)
                is SpanKind.Italic -> SpanStyle(fontStyle = FontStyle.Italic)
                is SpanKind.InlineCode ->
                    SpanStyle(fontFamily = FontFamily.Monospace, color = syntaxFunction)
                is SpanKind.FencedCode ->
                    SpanStyle(fontFamily = FontFamily.Monospace, color = fencedMuted)
                is SpanKind.Heading -> SpanStyle(
                    fontSize = (24 - kind.level.toInt() * 2).coerceIn(15, 22).sp,
                    fontWeight = FontWeight.Bold,
                    color = heading,
                )
                is SpanKind.Blockquote ->
                    SpanStyle(fontStyle = FontStyle.Italic, color = fencedMuted)
                is SpanKind.Task ->
                    if (kind.checked) SpanStyle(color = added) else SpanStyle()
                is SpanKind.Link, is SpanKind.Wikilink, is SpanKind.Image ->
                    SpanStyle(color = link, textDecoration = TextDecoration.Underline)
                else -> SpanStyle()
            }
            addStyle(style, start, end)
        }
    }
}

@Composable
private fun VaultScreen(vaultRoot: String, dark: Boolean) {
    val bg = if (dark) MdTokens.BackgroundDark else MdTokens.BackgroundLight
    val fg = if (dark) MdTokens.ForegroundDark else MdTokens.ForegroundLight
    val muted = if (dark) MdTokens.MutedForegroundDark else MdTokens.MutedForegroundLight
    val heading = if (dark) MdTokens.HeadingDark else MdTokens.HeadingLight
    val panel = if (dark) MdTokens.PanelDark else MdTokens.PanelLight
    val accent = if (dark) MdTokens.SidebarAccentDark else MdTokens.SidebarAccentLight
    val primary = if (dark) MdTokens.PrimaryDark else MdTokens.PrimaryLight
    val primaryFg = if (dark) MdTokens.PrimaryForegroundDark else MdTokens.PrimaryForegroundLight
    val secondary = if (dark) MdTokens.SecondaryDark else MdTokens.SecondaryLight
    val destructive = if (dark) MdTokens.DestructiveDark else MdTokens.DestructiveLight
    val scope = rememberCoroutineScope()
    var session by remember { mutableStateOf<VaultSession?>(null) }
    var notes by remember { mutableStateOf<List<String>>(emptyList()) }
    var currentPath by remember { mutableStateOf<String?>(null) }
    var currentBase by remember { mutableStateOf<String?>(null) }
    var editorText by remember { mutableStateOf("") }
    var preview by remember { mutableStateOf<AnnotatedString>(AnnotatedString("")) }
    var showPreview by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var status by remember { mutableStateOf("Opening vault…") }
    var searchJob by remember { mutableStateOf<Job?>(null) }

    fun fail(e: VaultClientException) {
        status = "${e::class.simpleName}: ${e.message ?: "engine error"}"
    }

    fun refresh(s: VaultSession, q: String = query) {
        scope.launch {
            try {
                notes = withContext(Dispatchers.IO) {
                    if (q.isBlank()) s.noteList() else s.search(q).map { it.path }
                }
                status = if (notes.isEmpty()) "No notes" else "${notes.size} notes"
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

    // Recompute the rendered preview from shared md-syntax spans (debounced).
    LaunchedEffect(editorText, showPreview) {
        if (!showPreview) return@LaunchedEffect
        delay(250)
        preview = withContext(Dispatchers.IO) { styledPreview(editorText, dark) }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(bg)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(16.dp),
    ) {
        Text("md", style = MaterialTheme.typography.headlineMedium, color = heading)
        Text(status, style = MaterialTheme.typography.bodySmall, color = muted)

        OutlinedTextField(
            value = query,
            onValueChange = { value ->
                query = value
                val s = session ?: return@OutlinedTextField
                searchJob?.cancel()
                searchJob = scope.launch {
                    delay(250)
                    refresh(s, value)
                }
            },
            label = { Text("Search notes") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
        )

        Row(
            modifier = Modifier.horizontalScroll(rememberScrollState()).padding(vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Button(
                onClick = {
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
                },
                colors = ButtonDefaults.buttonColors(containerColor = secondary, contentColor = fg),
            ) { Text("New") }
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
                colors = ButtonDefaults.buttonColors(containerColor = secondary, contentColor = fg),
            ) { Text("Sync") }
            Button(
                onClick = { showPreview = !showPreview },
                colors = ButtonDefaults.buttonColors(containerColor = secondary, contentColor = fg),
            ) { Text(if (showPreview) "Edit" else "Preview") }
            Button(
                onClick = {
                    val s = session ?: return@Button
                    val path = currentPath
                    if (path == null) {
                        status = "No note open"
                        return@Button
                    }
                    scope.launch {
                        try {
                            withContext(Dispatchers.IO) { s.noteWrite(path, editorText, currentBase) }
                            currentBase = editorText
                            status = "Saved $path"
                        } catch (e: VaultClientException) {
                            fail(e)
                        }
                    }
                },
                colors = ButtonDefaults.buttonColors(containerColor = primary, contentColor = primaryFg),
            ) { Text("Save") }
            Button(
                onClick = {
                    val s = session ?: return@Button
                    val path = currentPath ?: return@Button
                    scope.launch {
                        try {
                            withContext(Dispatchers.IO) { s.noteDelete(path) }
                            currentPath = null
                            currentBase = null
                            editorText = ""
                            status = "Deleted $path"
                            refresh(s)
                        } catch (e: VaultClientException) {
                            fail(e)
                        }
                    }
                },
                colors = ButtonDefaults.buttonColors(
                    containerColor = destructive,
                    contentColor = MdTokens.PrimaryForegroundLight,
                ),
            ) { Text("Delete") }
        }

        if (currentPath != null) {
            Text(currentPath!!, style = MaterialTheme.typography.titleSmall, color = fg)
            if (showPreview) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .background(panel, RoundedCornerShape(8.dp))
                        .padding(12.dp)
                        .verticalScroll(rememberScrollState()),
                ) {
                    Text(preview, color = fg)
                }
            } else {
                OutlinedTextField(
                    value = editorText,
                    onValueChange = { editorText = it },
                    modifier = Modifier.fillMaxWidth().weight(1f),
                )
            }
        } else {
            Text("Select a note", style = MaterialTheme.typography.titleSmall, color = muted)
        }

        // Folder-grouped tree (same grouping as Linux/Web file trees).
        val grouped = notes.groupBy { it.substringBeforeLast('/', "") }
        LazyColumn(modifier = Modifier.weight(1f).padding(top = 8.dp)) {
            for ((dir, files) in grouped.toSortedMap()) {
                if (dir.isNotEmpty() || grouped.size > 1) {
                    item(key = "header-$dir") {
                        Text(
                            "$dir/",
                            style = MaterialTheme.typography.labelMedium,
                            color = muted,
                            modifier = Modifier.padding(top = 10.dp, bottom = 2.dp),
                        )
                    }
                }
                items(files, key = { it }) { path ->
                    val name = path.substringAfterLast('/')
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 3.dp)
                            .background(
                                if (path == currentPath) accent else panel,
                                RoundedCornerShape(8.dp),
                            )
                            .clickable {
                                val s = session ?: return@clickable
                                scope.launch {
                                    try {
                                        val content = withContext(Dispatchers.IO) { s.noteRead(path) }
                                        currentPath = path
                                        currentBase = content
                                        editorText = content
                                        preview = withContext(Dispatchers.IO) { styledPreview(content, dark) }
                                        status = "Opened $path"
                                    } catch (e: VaultClientException) {
                                        fail(e)
                                    }
                                }
                            }
                            .padding(horizontal = 12.dp, vertical = 9.dp),
                    ) {
                        Text(name, color = fg)
                        if (dir.isNotEmpty()) {
                            Text(dir, style = MaterialTheme.typography.bodySmall, color = muted)
                        }
                    }
                }
            }
        }
    }
}
