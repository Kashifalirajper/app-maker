package com.example.sample

import android.app.Activity
import android.os.Bundle
import com.appmaker.screen.AppMakerScreen

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(AppMakerScreen(this))
    }
}
