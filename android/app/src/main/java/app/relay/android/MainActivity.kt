package app.relay.android

import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.graphics.toArgb
import androidx.lifecycle.lifecycleScope
import app.relay.android.ui.AppViewModel
import app.relay.android.ui.Relay
import app.relay.android.ui.RelayApp
import app.relay.android.ui.RelayTheme
import app.relay.android.ui.ThemeStore
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val viewModel: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        // Read synchronously so the first frame already has the chosen theme.
        Relay.choice = ThemeStore.load(this)
        super.onCreate(savedInstanceState)
        applySystemBars()
        lifecycleScope.launch { snapshotFlow { Relay.choice }.collect { applySystemBars() } }
        setContent { RelayTheme { RelayApp(viewModel) } }
    }

    /** Light icons on dark themes and dark icons on the light one; the window matches the theme's background. */
    private fun applySystemBars() {
        val transparent = android.graphics.Color.TRANSPARENT
        val style = if (Relay.palette.dark) SystemBarStyle.dark(transparent) else SystemBarStyle.light(transparent, transparent)
        enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
        window.setBackgroundDrawable(ColorDrawable(Relay.bg.toArgb()))
    }

    override fun onResume() {
        super.onResume()
        viewModel.onForeground()
        (application as RelayApplication).updates.resumeInstaller(this)
    }
}
