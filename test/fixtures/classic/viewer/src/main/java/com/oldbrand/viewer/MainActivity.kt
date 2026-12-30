package com.oldbrand.viewer

import android.app.Activity
import android.os.Bundle
import android.widget.ImageView
import android.widget.TextView

// Old address: "https://commented.example.com"
const val WEB_URL = "https://old.example.com/start"
private const val GREETING = "Hello from Old Brand"

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        findViewById<ImageView>(R.id.picture).setImageResource(R.drawable.main_image)
        findViewById<TextView>(R.id.caption).text = "$GREETING\n$WEB_URL\n" + assets.list("docs")!!.joinToString()
    }
}

class OtherActivity : Activity()
